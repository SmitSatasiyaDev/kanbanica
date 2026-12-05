import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  spaceRows: [] as unknown[],
  listRows: [] as unknown[],
  listOrderBy: [] as SQL[][],
  accessible: [] as string[],
}));

vi.mock("@/lib/permissions", () => ({
  getAccessibleSpaceIds: vi.fn(async () => h.accessible),
}));
vi.mock("@/lib/db", () => ({
  db: {
    // The loader runs two selects: projects, then lists. The list select is
    // the only one that selects `spaceId`.
    select: (fields: Record<string, unknown>) => ({
      from: () => ({
        where: () => ({
          orderBy: (...order: SQL[]) => {
            if ("spaceId" in fields) {
              h.listOrderBy.push(order);
              return Promise.resolve(h.listRows);
            }
            return Promise.resolve(h.spaceRows);
          },
        }),
      }),
    }),
  },
}));

import { firstListOrder } from "@/lib/list-order";
import { loadStatusCopySources } from "@/lib/status-copy-sources";

const dialect = new PgDialect();
const render = (order: SQL[]) => order.map((o) => dialect.sqlToQuery(o).sql);

beforeEach(() => {
  h.spaceRows = [];
  h.listRows = [];
  h.listOrderBy = [];
  h.accessible = ["sp-1", "sp-2", "sp-3"];
});

describe("loadStatusCopySources", () => {
  it("reads each project's lists in the order statusSeedsFromProject copies from", async () => {
    await loadStatusCopySources("user-1", "ws-1");
    expect(h.listOrderBy).toHaveLength(1);
    expect(render(h.listOrderBy[0])).toEqual(render(firstListOrder()));
  });

  it("takes the first list per project, keeps project order and drops projects with no list", async () => {
    h.spaceRows = [
      { id: "sp-1", name: "Alpha", logoEmoji: null },
      { id: "sp-2", name: "Beta", logoEmoji: "🚀" },
      { id: "sp-3", name: "Gamma", logoEmoji: null },
    ];
    h.listRows = [
      { spaceId: "sp-2", name: "Beta board" },
      { spaceId: "sp-1", name: "Alpha first" },
      { spaceId: "sp-1", name: "Alpha second" },
    ];

    const sources = await loadStatusCopySources("user-1", "ws-1");

    expect(sources).toEqual([
      {
        id: "sp-1",
        name: "Alpha",
        logoEmoji: null,
        firstListName: "Alpha first",
      },
      {
        id: "sp-2",
        name: "Beta",
        logoEmoji: "🚀",
        firstListName: "Beta board",
      },
    ]);
  });

  it("returns nothing, and runs no query, when the user can open no project", async () => {
    h.accessible = [];
    expect(await loadStatusCopySources("user-1", "ws-1")).toEqual([]);
    expect(h.listOrderBy).toHaveLength(0);
  });
});
