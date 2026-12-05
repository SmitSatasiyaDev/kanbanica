import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  inserts: [] as unknown[],
  conflictCalls: 0,
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      const rows = h.selectQueue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      for (const m of ["from", "where", "orderBy"]) {
        chain[m] = () => chain;
      }
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(rows).then(resolve);
      return chain;
    }),
    insert: vi.fn(() => {
      const chain: Record<string, unknown> = {};
      chain.values = (v: unknown) => {
        h.inserts.push(v);
        return chain;
      };
      chain.onConflictDoNothing = () => {
        h.conflictCalls += 1;
        return chain;
      };
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(undefined).then(resolve);
      return chain;
    }),
  },
}));

import { findOrCreateTagsByNames } from "@/lib/tags";

beforeEach(() => {
  h.selectQueue.length = 0;
  h.inserts.length = 0;
  h.conflictCalls = 0;
});

describe("findOrCreateTagsByNames", () => {
  it("returns the ids of tags that exist, case-insensitively, and creates nothing", async () => {
    h.selectQueue.push([{ id: "t1", name: "Backend" }]);

    const res = await findOrCreateTagsByNames("ws-1", ["backend"]);

    expect(res).toEqual(new Map([["backend", "t1"]]));
    expect(h.inserts).toHaveLength(0);
  });

  it("prefers the exact-case tag, else the oldest, when two differ only in case", async () => {
    // Oldest first, as the query orders them.
    const both = [
      { id: "old", name: "Bug" },
      { id: "new", name: "bug" },
    ];
    h.selectQueue.push(both);
    expect((await findOrCreateTagsByNames("ws-1", ["bug"])).get("bug")).toBe(
      "new"
    );
    h.selectQueue.push(both);
    expect((await findOrCreateTagsByNames("ws-1", ["BUG"])).get("bug")).toBe(
      "old"
    );
  });

  it("creates the missing names with ON CONFLICT DO NOTHING and takes the ids from a re-select", async () => {
    // The first select finds nothing. Another request creates "Fresh" at the
    // same moment and wins: the re-select returns its row, not ours.
    h.selectQueue.push([], [{ id: "winner", name: "Fresh" }]);

    const res = await findOrCreateTagsByNames("ws-1", ["Fresh"]);

    expect(h.inserts).toHaveLength(1);
    expect(h.conflictCalls).toBe(1);
    expect(res.get("fresh")).toBe("winner");
  });

  it("uses the generated id when the insert went through", async () => {
    h.selectQueue.push([], []);
    // The re-select sees our own rows after the insert; with none returned
    // (a mock quirk) the generated id is used.
    const res = await findOrCreateTagsByNames("ws-1", ["Fresh"]);
    const [rows] = h.inserts as { id: string; name: string }[][];
    expect(res.get("fresh")).toBe(rows[0].id);
  });

  it("makes no query for no names", async () => {
    expect(await findOrCreateTagsByNames("ws-1", ["  ", ""])).toEqual(
      new Map()
    );
    expect(h.inserts).toHaveLength(0);
  });
});
