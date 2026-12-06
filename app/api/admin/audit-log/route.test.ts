import { PgDialect } from "drizzle-orm/pg-core";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  wheres: [] as unknown[],
}));

vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.getAdminSession }));
// The mocked db never evaluates WHERE, so the search is proved by rendering
// the condition the route built and matching its pattern the way PostgreSQL
// LIKE does.
vi.mock("@/lib/db", () => {
  const select = () => {
    const chain: Record<string, unknown> = {};
    chain.where = (condition: unknown) => {
      h.wheres.push(condition);
      return chain;
    };
    for (const m of ["from", "orderBy", "limit", "offset"]) {
      chain[m] = () => chain;
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve([{ count: 0 }]).then(resolve);
    return chain;
  };
  return { db: { select: vi.fn(select) } };
});

import { GET } from "./route";

/** PostgreSQL LIKE: `%` any run, `_` any one character, `\` escapes the next. */
function likeToRegExp(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\") {
      i += 1;
      source += (pattern[i] ?? "").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    } else if (ch === "%") {
      source += ".*";
    } else if (ch === "_") {
      source += ".";
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    }
  }
  return new RegExp(`^${source}$`, "isu");
}

const ACTIONS = [
  "orbit.user_banned",
  "orbit.role_changed",
  "user.created",
  "quota 50% reached",
  "discount_100%",
  "back\\slash",
];

async function searchPattern(search: string): Promise<string> {
  h.wheres.length = 0;
  const res = await GET(
    new NextRequest(
      `http://localhost/api/admin/audit-log?search=${encodeURIComponent(search)}`
    )
  );
  expect(res.status).toBe(200);
  const where = new PgDialect().sqlToQuery(h.wheres[0] as never);
  expect(where.sql).toContain("ilike");
  return where.params[0] as string;
}

const matches = (pattern: string) =>
  ACTIONS.filter((action) => likeToRegExp(pattern).test(action));

beforeEach(() => {
  h.wheres.length = 0;
  h.getAdminSession.mockReset().mockResolvedValue({ user: { id: "a1" } });
});

describe("GET /api/admin/audit-log search", () => {
  it("refuses a non-admin", async () => {
    h.getAdminSession.mockResolvedValue(null);
    const res = await GET(
      new NextRequest("http://localhost/api/admin/audit-log")
    );
    expect(res.status).toBe(403);
  });

  it("a literal % matches only actions that contain a percent sign", async () => {
    const pattern = await searchPattern("%");
    expect(matches(pattern)).toEqual(["quota 50% reached", "discount_100%"]);
  });

  it("a literal _ matches only actions that contain an underscore", async () => {
    const pattern = await searchPattern("_");
    expect(matches(pattern)).toEqual([
      "orbit.user_banned",
      "orbit.role_changed",
      "discount_100%",
    ]);
  });

  it("an underscore does not stand for any one character", async () => {
    // Unescaped, `user_c` would also match "user.created".
    const pattern = await searchPattern("user_c");
    expect(matches(pattern)).toEqual([]);
  });

  it("a backslash matches itself", async () => {
    const pattern = await searchPattern("\\");
    expect(matches(pattern)).toEqual(["back\\slash"]);
  });

  it("plain text still matches as a substring", async () => {
    const pattern = await searchPattern("orbit.");
    expect(matches(pattern)).toEqual([
      "orbit.user_banned",
      "orbit.role_changed",
    ]);
  });
});
