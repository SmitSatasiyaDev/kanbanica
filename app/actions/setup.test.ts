import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_ROLE } from "@/config/platform";

const calls: string[] = [];
const executed: unknown[] = [];
const inserted: { table: unknown; values: Record<string, unknown> }[] = [];
let countRows: { c: number }[] = [{ c: 0 }];

const tx = {
  execute: (arg: unknown) => {
    calls.push("execute");
    executed.push(arg);
    return Promise.resolve([]);
  },
  select: () => {
    calls.push("select");
    return { from: () => Promise.resolve(countRows) };
  },
  insert: (table: unknown) => {
    calls.push("insert");
    return {
      values: (values: Record<string, unknown>) => {
        inserted.push({ table, values });
        return Promise.resolve();
      },
    };
  },
};

vi.mock("@/lib/db", () => ({
  db: {
    transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
  },
}));
vi.mock("better-auth/crypto", () => ({ hashPassword: async () => "hashed" }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { account, user } from "@/db/schema";
import { createFirstAdmin } from "./setup";

const valid = {
  name: "Ada",
  email: "  Ada@Example.COM ",
  password: "password123",
};

beforeEach(() => {
  calls.length = 0;
  executed.length = 0;
  inserted.length = 0;
  countRows = [{ c: 0 }];
});

describe("createFirstAdmin", () => {
  it("takes the first-admin lock before counting", async () => {
    await createFirstAdmin(valid);
    expect(calls.slice(0, 2)).toEqual(["execute", "select"]);
    const { sql } = new PgDialect().sqlToQuery(executed[0] as never);
    expect(sql).toContain("pg_advisory_xact_lock");
  });

  it("refuses when a user already exists", async () => {
    countRows = [{ c: 1 }];
    await expect(createFirstAdmin(valid)).resolves.toEqual({
      error: "This instance is already set up.",
    });
    expect(calls).not.toContain("insert");
  });

  it("creates user then credential account on an empty instance", async () => {
    await expect(createFirstAdmin(valid)).resolves.toEqual({ ok: true });
    expect(inserted).toHaveLength(2);
    expect(inserted[0].table).toBe(user);
    expect(inserted[1].table).toBe(account);
    expect(inserted[0].values).toMatchObject({
      email: "ada@example.com",
      role: ADMIN_ROLE,
      emailVerified: true,
    });
    expect(inserted[1].values).toMatchObject({
      providerId: "credential",
      password: "hashed",
    });
  });

  it("rejects an invalid email", async () => {
    await expect(
      createFirstAdmin({ ...valid, email: "nope" })
    ).resolves.toEqual({ error: "Enter a valid email address" });
  });
});
