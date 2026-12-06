import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  inserted: [] as unknown[],
  conflict: undefined as unknown,
  returned: [] as { key: string; windowStart: Date; count: number }[],
  fail: false,
  deleteWhere: undefined as unknown,
  deleted: [] as unknown[],
  peeked: [] as { count: number }[],
  peekWhere: undefined as unknown,
  peekWrites: 0,
  updateSet: undefined as unknown,
  updateWhere: undefined as unknown,
  updates: [] as { set: unknown; where: unknown }[],
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: () => ({
        where: (w: unknown) => {
          h.peekWhere = w;
          return {
            limit: async () => {
              if (h.fail) {
                throw new Error("db down");
              }
              return h.peeked;
            },
          };
        },
      }),
    })),
    insert: vi.fn(() => ({
      values: (v: unknown) => {
        h.inserted.push(v);
        return {
          onConflictDoUpdate: (c: unknown) => {
            h.conflict = c;
            return {
              returning: async () => {
                if (h.fail) {
                  throw new Error("db down");
                }
                return h.returned;
              },
            };
          },
        };
      },
    })),
    delete: vi.fn(() => ({
      where: (w: unknown) => {
        h.deleteWhere = w;
        return { returning: async () => h.deleted };
      },
    })),
    update: vi.fn(() => ({
      set: (s: unknown) => {
        h.updateSet = s;
        return {
          where: async (w: unknown) => {
            if (h.fail) {
              throw new Error("db down");
            }
            h.updateWhere = w;
            h.updates.push({ set: s, where: w });
          },
        };
      },
    })),
  },
}));

import {
  consumeRateLimits,
  deleteOldRateLimitRows,
  peekRateLimit,
  RATE_LIMIT_RETENTION_MS,
  rateLimitDb,
  refundRateLimit,
  retryAfterSeconds,
  windowStartFor,
} from "@/lib/rate-limit-db";

const dialect = new PgDialect();

beforeEach(() => {
  h.inserted.length = 0;
  h.conflict = undefined;
  h.returned = [];
  h.fail = false;
  h.deleted = [];
  h.peeked = [];
  h.updateSet = undefined;
  h.updateWhere = undefined;
  h.updates.length = 0;
});

describe("window math", () => {
  it("aligns a window to a multiple of its length", () => {
    const minute = 60_000;
    const now = 10 * minute + 12_345;
    expect(windowStartFor(now, minute)).toBe(10 * minute);
    expect(windowStartFor(10 * minute, minute)).toBe(10 * minute);
    expect(windowStartFor(10 * minute - 1, minute)).toBe(9 * minute);
  });

  it("retryAfter is the whole seconds left in the window, at least 1", () => {
    const minute = 60_000;
    expect(retryAfterSeconds(10 * minute + 12_345, minute)).toBe(48);
    expect(retryAfterSeconds(10 * minute, minute)).toBe(60);
    expect(retryAfterSeconds(11 * minute - 1, minute)).toBe(1);
  });
});

describe("consumeRateLimits", () => {
  const now = 10 * 60_000 + 5000;
  const start = new Date(10 * 60_000);

  it("upserts every key in one statement with the window start and cost", async () => {
    h.returned = [
      { key: "mcp:token:t1", windowStart: start, count: 1 },
      { key: "task-attachment:u1", windowStart: start, count: 5 },
    ];
    await consumeRateLimits(
      [
        { key: "mcp:token:t1", limit: 120, windowMs: 60_000 },
        { key: "task-attachment:u1", limit: 60, windowMs: 60_000, cost: 5 },
      ],
      now
    );
    expect(h.inserted).toEqual([
      [
        { key: "mcp:token:t1", windowStart: start, count: 1 },
        { key: "task-attachment:u1", windowStart: start, count: 5 },
      ],
    ]);
    // The conflict adds to the stored count in SQL (atomic across processes).
    const set = (h.conflict as { set: { count: unknown } }).set.count;
    expect(dialect.sqlToQuery(set as never).sql).toContain("excluded.count");
  });

  it("lists the rows in key order whatever order the checks come in (no lock-order deadlocks)", async () => {
    h.returned = [];
    await consumeRateLimits(
      [
        { key: "zzz", limit: 5, windowMs: 60_000 },
        { key: "aaa", limit: 5, windowMs: 60_000 },
      ],
      now
    );
    expect((h.inserted[0] as { key: string }[]).map((r) => r.key)).toEqual([
      "aaa",
      "zzz",
    ]);
  });

  it("allows up to the limit and blocks the call after it", async () => {
    h.returned = [{ key: "k", windowStart: start, count: 60 }];
    const atLimit = await rateLimitDb("k", 60, 60_000);
    expect(atLimit).toMatchObject({ key: "k", ok: true, retryAfter: 0 });

    h.returned = [{ key: "k", windowStart: start, count: 61 }];
    const over = await consumeRateLimits(
      [{ key: "k", limit: 60, windowMs: 60_000 }],
      now
    );
    expect(over).toEqual([{ key: "k", ok: false, retryAfter: 55 }]);
  });

  it("a costly call that pushes the total over the limit is blocked", async () => {
    h.returned = [{ key: "up", windowStart: start, count: 62 }];
    const [d] = await consumeRateLimits(
      [{ key: "up", limit: 60, windowMs: 60_000, cost: 5 }],
      now
    );
    expect(d.ok).toBe(false);
  });

  it("decides each key by its own limit", async () => {
    h.returned = [
      { key: "mcp:token:t1", windowStart: start, count: 121 },
      { key: "mcp:user:u1", windowStart: start, count: 121 },
    ];
    const decisions = await consumeRateLimits(
      [
        { key: "mcp:token:t1", limit: 120, windowMs: 60_000 },
        { key: "mcp:user:u1", limit: 300, windowMs: 60_000 },
      ],
      now
    );
    expect(decisions.map((d) => [d.key, d.ok])).toEqual([
      ["mcp:token:t1", false],
      ["mcp:user:u1", true],
    ]);
  });

  it("rejects the same key twice in one call and an empty call does nothing", async () => {
    await expect(
      consumeRateLimits([
        { key: "k", limit: 1, windowMs: 1000 },
        { key: "k", limit: 1, windowMs: 1000 },
      ])
    ).rejects.toThrow();
    expect(await consumeRateLimits([])).toEqual([]);
    expect(h.inserted).toHaveLength(0);
  });

  it("throws when the database fails, so callers choose open or closed", async () => {
    h.fail = true;
    await expect(rateLimitDb("k", 1, 1000)).rejects.toThrow("db down");
  });
});

describe("peekRateLimit", () => {
  const now = 10 * 60_000 + 5000;

  it("reads the window's count without adding to it", async () => {
    h.peeked = [{ count: 3 }];
    const decision = await peekRateLimit("k", 5, 60_000, now);
    expect(decision).toEqual({ key: "k", ok: true, retryAfter: 0 });
    expect(h.inserted).toHaveLength(0);
    const where = dialect.sqlToQuery(h.peekWhere as never);
    expect(where.sql).toContain('"key" =');
    expect(where.sql).toContain('"window_start" =');
    expect(where.params).toContain("k");
    expect(where.params).toContain(new Date(10 * 60_000).toISOString());
  });

  it("an empty window is allowed", async () => {
    h.peeked = [];
    expect((await peekRateLimit("k", 5, 60_000, now)).ok).toBe(true);
  });

  it("a window already at the limit is blocked, with the seconds left", async () => {
    h.peeked = [{ count: 5 }];
    expect(await peekRateLimit("k", 5, 60_000, now)).toEqual({
      key: "k",
      ok: false,
      retryAfter: 55,
    });
  });

  it("throws when the database fails, so the caller chooses open or closed", async () => {
    h.fail = true;
    await expect(peekRateLimit("k", 5, 60_000, now)).rejects.toThrow("db down");
  });
});

describe("refundRateLimit", () => {
  const now = 10 * 60_000 + 5000;
  const start = new Date(10 * 60_000);

  it("takes one off each counter of the window the slot was taken in, never below zero", async () => {
    await refundRateLimit(
      [
        { key: "a", windowMs: 60_000 },
        { key: "b", windowMs: 15 * 60_000 },
      ],
      now
    );

    const set = h.updateSet as { count: never };
    expect(dialect.sqlToQuery(set.count).sql).toBe(
      'GREATEST("rate_limit_counter"."count" - 1, 0)'
    );
    // One statement per counter, each on its own (key, window start).
    const wheres = h.updates.map((u) => dialect.sqlToQuery(u.where as never));
    expect(wheres.map((w) => w.sql)).toEqual([
      '("rate_limit_counter"."key" = $1 and "rate_limit_counter"."window_start" = $2)',
      '("rate_limit_counter"."key" = $1 and "rate_limit_counter"."window_start" = $2)',
    ]);
    expect(wheres.map((w) => w.params)).toEqual([
      ["a", start.toISOString()],
      ["b", new Date(0).toISOString()],
    ]);
  });

  it("works in key order, so it cannot deadlock with a concurrent upsert", async () => {
    await refundRateLimit(
      [
        { key: "zzz", windowMs: 60_000 },
        { key: "aaa", windowMs: 60_000 },
      ],
      now
    );

    const keys = h.updates.map(
      (u) => dialect.sqlToQuery(u.where as never).params[0]
    );
    expect(keys).toEqual(["aaa", "zzz"]);
  });

  it("does nothing for an empty list", async () => {
    await refundRateLimit([], now);
    expect(h.updateWhere).toBeUndefined();
  });

  it("throws when the database fails, so the caller chooses", async () => {
    h.fail = true;
    await expect(
      refundRateLimit([{ key: "a", windowMs: 60_000 }], now)
    ).rejects.toThrow("db down");
  });
});

describe("cleanup", () => {
  it("deletes windows that started more than an hour ago", async () => {
    h.deleted = [{ key: "a" }, { key: "b" }];
    const now = 1_000_000_000_000;
    expect(await deleteOldRateLimitRows(now)).toBe(2);
    const where = dialect.sqlToQuery(h.deleteWhere as never);
    expect(where.sql).toContain('"window_start" <');
    expect(where.params[0]).toEqual(
      new Date(now - RATE_LIMIT_RETENTION_MS).toISOString()
    );
    expect(RATE_LIMIT_RETENTION_MS).toBe(3_600_000);
  });
});
