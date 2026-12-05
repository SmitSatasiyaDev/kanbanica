import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  wheres: [] as unknown[],
  selects: 0,
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      h.selects += 1;
      const chain: Record<string, unknown> = {};
      chain.from = () => chain;
      chain.where = (w: unknown) => {
        h.wheres.push(w);
        return Promise.resolve(h.rows);
      };
      return chain;
    }),
  },
}));

import { fieldRefsById } from "@/lib/services/custom-field-service";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

beforeEach(() => {
  h.rows = [];
  h.wheres = [];
  h.selects = 0;
});

describe("fieldRefsById", () => {
  it("asks the database nothing for no ids", async () => {
    expect(await fieldRefsById("ws-1", [])).toEqual(new Map());
    expect(h.selects).toBe(0);
  });

  it("returns id, slug and name per field, leaving archived fields out", async () => {
    h.rows = [
      { id: "f1", slug: "severity", name: "Severity" },
      { id: "f2", slug: "points", name: "Points" },
    ];
    const refs = await fieldRefsById("ws-1", ["f1", "f2", "f3"]);
    expect(refs).toEqual(
      new Map([
        ["f1", { id: "f1", slug: "severity", name: "Severity" }],
        ["f2", { id: "f2", slug: "points", name: "Points" }],
      ])
    );
    expect(h.selects).toBe(1);
    const where = render(h.wheres[0]);
    expect(where.sql).toContain('"custom_field_definition"."id" in (');
    expect(where.sql).toContain('"custom_field_definition"."is_archived" = $');
    expect(where.params).toEqual(
      expect.arrayContaining(["f1", "f2", "f3", false])
    );
  });

  it("only reads fields of the given workspace, so another workspace's field id gives nothing", async () => {
    await fieldRefsById("ws-1", ["f-other"]);
    const where = render(h.wheres[0]);
    expect(where.sql).toContain('"custom_field_definition"."workspace_id" = $');
    expect(where.params).toEqual(expect.arrayContaining(["ws-1", "f-other"]));
    // The workspace guard is ANDed with the id list, not an alternative to it.
    expect(where.sql).not.toContain(" or ");
  });
});
