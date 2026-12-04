import { Readable } from "node:stream";
import { DrizzleQueryError, SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The admin CLI helpers: argument parsing, stdin password, case-insensitive
// email lookup and session revocation on a password reset.

const h = vi.hoisted(() => ({ eq: vi.fn() }));

vi.mock("better-auth/crypto", () => ({ hashPassword: async () => "hashed" }));
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
// Record the conditions the helpers build; the real builder still runs.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  return { ...actual, eq: h.eq };
});

import { account, session, user } from "@/db/schema";
import { db } from "@/lib/db";
import { dbState } from "@/test/authz-mock";
import {
  CREATE_ADMIN_USAGE,
  describeCliError,
  PASSWORD_STDIN_TTY_HINT,
  parseCreateAdminArgs,
  passwordStdinError,
  promoteToAdmin,
  readPasswordFromStdin,
  upsertAdmin,
} from "./admin-cli";

type Db = Parameters<typeof upsertAdmin>[0];
const testDb = db as unknown as Db;

beforeEach(() => {
  dbState.reset();
  h.eq.mockClear();
});

const render = (x: unknown) => new PgDialect().sqlToQuery(x as SQL).sql;

// True when some recorded eq() compares `lower("user"."email")` to `value`.
const lowerEmailEq = (value: string) =>
  h.eq.mock.calls.some(
    ([a, v]: unknown[]) =>
      a instanceof SQL && render(a) === 'lower("user"."email")' && v === value
  );

const writesTo = (op: string, table: unknown) =>
  dbState.writes.filter((w) => w.op === op && w.table === table);

// The object passed to the `.values(...)` / `.set(...)` call of a write.
const payload = (w: { args: unknown[] }, method: "values" | "set") =>
  w.args[w.args.indexOf(method) + 1] as Record<string, unknown>;

describe("parseCreateAdminArgs", () => {
  it("parses the legacy argv form", () => {
    expect(
      parseCreateAdminArgs(["Admin@Example.COM", "secret123", "Super Admin"])
    ).toEqual({
      email: "admin@example.com",
      password: "secret123",
      passwordFromStdin: false,
      name: "Super Admin",
    });
  });

  it("parses --password-stdin anywhere", () => {
    const expected = {
      email: "a@x.io",
      password: null,
      passwordFromStdin: true,
      name: "Ops",
    };
    expect(parseCreateAdminArgs(["--password-stdin", "a@x.io", "Ops"])).toEqual(
      expected
    );
    expect(parseCreateAdminArgs(["a@x.io", "--password-stdin", "Ops"])).toEqual(
      expected
    );
    expect(parseCreateAdminArgs(["a@x.io", "--password-stdin"])).toEqual({
      ...expected,
      name: "Admin",
    });
  });

  it("missing parts give the usage", () => {
    expect(parseCreateAdminArgs([])).toEqual({ error: CREATE_ADMIN_USAGE });
    expect(parseCreateAdminArgs(["a@x.io"])).toEqual({
      error: CREATE_ADMIN_USAGE,
    });
  });
});

describe("readPasswordFromStdin", () => {
  it("strips one trailing newline", async () => {
    expect(await readPasswordFromStdin(Readable.from(["hunter2-pass\n"]))).toBe(
      "hunter2-pass"
    );
    expect(await readPasswordFromStdin(Readable.from(["pw\r\n"]))).toBe("pw");
    expect(await readPasswordFromStdin(Readable.from(["a b c\n\n"]))).toBe(
      "a b c\n"
    );
  });

  it("rejects an empty stdin", async () => {
    await expect(readPasswordFromStdin(Readable.from([""]))).rejects.toThrow(
      "No password received on stdin."
    );
  });
});

describe("passwordStdinError", () => {
  it("a terminal on stdin gets the usage hint instead of blocking", () => {
    expect(passwordStdinError({ isTTY: true })).toBe(PASSWORD_STDIN_TTY_HINT);
    expect(PASSWORD_STDIN_TTY_HINT).toContain("--password-stdin");
  });

  it("a pipe on stdin is accepted", () => {
    expect(passwordStdinError({ isTTY: false })).toBeNull();
    expect(passwordStdinError({})).toBeNull();
  });
});

describe("describeCliError", () => {
  // A failed insert's DrizzleQueryError carries the bound params, which
  // include the new scrypt password hash. It must never reach the console.
  it("drops the params of a failed query", () => {
    const error = new DrizzleQueryError(
      'insert into "account" ("password") values ($1)',
      ["scrypt-hash-abc123:salt"],
      new Error('duplicate key value violates unique constraint "x"')
    );

    const text = describeCliError(error);

    expect(text).not.toContain("scrypt-hash-abc123");
    expect(text).not.toContain("params");
    expect(text).toContain("duplicate key value");
  });

  it("keeps a plain error's message", () => {
    expect(describeCliError(new Error("No password received on stdin."))).toBe(
      "No password received on stdin."
    );
  });

  it("anything else is generic", () => {
    expect(describeCliError({ params: ["secret"] })).toBe("Unknown error");
  });
});

describe("upsertAdmin", () => {
  it("new admin: lowercased, verified, credential account", async () => {
    dbState.selectQueue.push([]);

    const res = await upsertAdmin(testDb, {
      email: "Admin@Example.com",
      password: "pw-123456",
      name: "A",
    });

    expect(res.outcome).toBe("created");
    const [userInsert] = writesTo("insert", user);
    expect(payload(userInsert, "values")).toMatchObject({
      email: "admin@example.com",
      role: "admin",
      emailVerified: true,
    });
    const [accountInsert] = writesTo("insert", account);
    expect(payload(accountInsert, "values")).toMatchObject({
      providerId: "credential",
      password: "hashed",
    });
    expect(writesTo("delete", session)).toHaveLength(0);
    expect(lowerEmailEq("admin@example.com")).toBe(true);
  });

  it("existing mixed-case user is matched ignoring case, fixed and signed out", async () => {
    dbState.selectQueue.push(
      [{ id: "u1", email: "Admin@Example.com" }],
      [{ id: "acc1" }]
    );

    const res = await upsertAdmin(testDb, {
      email: "Admin@Example.com",
      password: "pw-123456",
      name: "A",
    });

    expect(res).toMatchObject({
      outcome: "updated",
      userId: "u1",
      emailFixed: true,
    });
    const [userUpdate] = writesTo("update", user);
    expect(payload(userUpdate, "set")).toMatchObject({
      email: "admin@example.com",
      role: "admin",
      emailVerified: true,
    });
    const [accountUpdate] = writesTo("update", account);
    expect(payload(accountUpdate, "set")).toMatchObject({ password: "hashed" });
    expect(writesTo("delete", session)).toHaveLength(1);
    expect(
      h.eq.mock.calls.some(([a, v]: unknown[]) => a === session.userId && v === "u1")
    ).toBe(true);
    expect(lowerEmailEq("admin@example.com")).toBe(true);
  });

  it("existing user with an already lowercase email is not reported as fixed", async () => {
    dbState.selectQueue.push(
      [{ id: "u1", email: "admin@example.com" }],
      [{ id: "acc1" }]
    );

    const res = await upsertAdmin(testDb, {
      email: "admin@example.com",
      password: "pw-123456",
      name: "A",
    });

    expect(res.emailFixed).toBe(false);
  });

  it("two accounts differing only by case: refused, nothing written", async () => {
    dbState.selectQueue.push([
      { id: "u1", email: "Admin@Example.com" },
      { id: "u2", email: "admin@example.com" },
    ]);

    await expect(
      upsertAdmin(testDb, {
        email: "admin@example.com",
        password: "pw-123456",
        name: "A",
      })
    ).rejects.toThrow(
      "More than one account matches admin@example.com ignoring case. Rename or remove the duplicate first."
    );
    expect(dbState.writes).toEqual([]);
  });
});

describe("promoteToAdmin", () => {
  it("matches ignoring case", async () => {
    await promoteToAdmin(testDb, " A@X.io ");

    expect(lowerEmailEq("a@x.io")).toBe(true);
    expect(writesTo("update", user)).toHaveLength(1);
  });
});
