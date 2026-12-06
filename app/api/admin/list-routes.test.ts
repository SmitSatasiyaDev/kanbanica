import { PgDialect } from "drizzle-orm/pg-core";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The three admin list routes (workspaces, tickets, audit log) share one query
// string parser. A page that is not a number used to become OFFSET NaN and a
// NUL in the search text a Postgres error, both answered 500; `%` and `_` in
// the search acted as wildcards on two of the routes.

const h = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  wheres: [] as unknown[],
  offsets: [] as unknown[],
}));

vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.getAdminSession }));
// The mocked db never evaluates anything, so the routes are proved by what
// they hand to it: the rendered WHERE and the OFFSET.
vi.mock("@/lib/db", () => {
  const select = () => {
    const chain: Record<string, unknown> = {};
    chain.where = (condition: unknown) => {
      h.wheres.push(condition);
      return chain;
    };
    chain.offset = (n: unknown) => {
      h.offsets.push(n);
      // What Postgres does with OFFSET NaN, a negative or an out-of-range number.
      if (
        typeof n !== "number" ||
        !Number.isSafeInteger(n) ||
        n < 0 ||
        n > 100_000_000
      ) {
        throw new Error("invalid OFFSET");
      }
      return chain;
    };
    for (const m of ["from", "orderBy", "limit", "leftJoin", "innerJoin"]) {
      chain[m] = () => chain;
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve([{ count: 0 }]).then(resolve);
    return chain;
  };
  return { db: { select: vi.fn(select) } };
});

import { GET as auditLog } from "./audit-log/route";
import { GET as tickets } from "./tickets/route";
import { GET as workspaces } from "./workspaces/route";

const ROUTES = [
  ["workspaces", workspaces],
  ["tickets", tickets],
  ["audit-log", auditLog],
] as const;

const request = (name: string, query: string) =>
  new NextRequest(`http://localhost/api/admin/${name}?${query}`);

beforeEach(() => {
  h.wheres.length = 0;
  h.offsets.length = 0;
  h.getAdminSession.mockReset().mockResolvedValue({ user: { id: "a1" } });
});

describe.each(ROUTES)("GET /api/admin/%s", (name, GET) => {
  it("refuses a non-admin", async () => {
    h.getAdminSession.mockResolvedValue(null);
    expect((await GET(request(name, ""))).status).toBe(403);
  });

  it.each([
    ["letters", "abc"],
    ["a negative number", "-5"],
    ["zero", "0"],
    ["a float", "2.5"],
    ["an exponent", "1e9"],
    ["a huge number", "999999999999999999999"],
  ])("answers 200 with page 1 for page=%s (%s)", async (_label, page) => {
    const res = await GET(request(name, `page=${page}`));

    expect(res.status).toBe(200);
    expect((await res.json()).page).toBe(1);
    expect(h.offsets).toHaveLength(1);
    expect(h.offsets[0]).toBe(0);
  });

  it("turns page 3 into an offset of 100", async () => {
    const res = await GET(request(name, "page=3"));

    expect((await res.json()).page).toBe(3);
    expect(h.offsets).toContain(100);
  });

  it("answers 200 for a search with a NUL byte, and sends no NUL to the database", async () => {
    const res = await GET(request(name, "search=ab%00cd"));

    expect(res.status).toBe(200);
    const where = new PgDialect().sqlToQuery(h.wheres[0] as never);
    expect(where.params).toEqual(["%abcd%"]);
  });

  it("matches % and _ in the search literally", async () => {
    await GET(request(name, `search=${encodeURIComponent("50%_off")}`));

    const where = new PgDialect().sqlToQuery(h.wheres[0] as never);
    expect(where.sql).toContain("ilike");
    expect(where.params).toEqual(["%50\\%\\_off%"]);
  });

  it("adds no search condition for an empty or control-only search", async () => {
    await GET(request(name, "search=%00%01"));

    // No WHERE at all (or an empty one): nothing to render.
    expect(h.wheres.every((w) => w === undefined)).toBe(true);
  });
});

describe("GET /api/admin/tickets filters", () => {
  it("still applies a known status next to the search", async () => {
    await tickets(request("tickets", "search=x&status=OPEN"));

    const where = new PgDialect().sqlToQuery(h.wheres[0] as never);
    expect(where.params).toEqual(["%x%", "OPEN"]);
  });

  it("ignores an unknown status", async () => {
    const res = await tickets(request("tickets", "status=BOGUS"));

    expect(res.status).toBe(200);
    expect(h.wheres.every((w) => w === undefined)).toBe(true);
  });
});
