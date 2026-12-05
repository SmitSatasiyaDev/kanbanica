import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { firstListOrder } from "@/lib/list-order";

const dialect = new PgDialect();

describe("firstListOrder", () => {
  // The first list of a project is the one "copy statuses from" reads
  // (statusSeedsFromProject), so every reader of "first list per project"
  // must share this order.
  it("orders by order index, then creation time, then id", () => {
    const rendered = firstListOrder().map((o) => dialect.sqlToQuery(o).sql);
    expect(rendered).toEqual([
      '"list"."order_index" asc',
      '"list"."created_at" asc',
      '"list"."id" asc',
    ]);
  });
});
