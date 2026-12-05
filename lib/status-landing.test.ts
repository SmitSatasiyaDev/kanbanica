import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

// The real builders are used on purpose: the helpers' ORDER BY is the whole
// behavior, and a mocked select cannot observe it. The fake database below
// records what the helper passes to each builder step, and the test renders
// that SQL with the Postgres dialect.
import {
  doneStatus,
  doneStatusId,
  landingStatusId,
  statusIdByRole,
} from "@/lib/status-landing";

const dialect = new PgDialect();
const render = (value: SQL) => dialect.sqlToQuery(value);

function fakeDb(rows: { id: string; name?: string; role?: string | null }[]) {
  const calls = {
    select: vi.fn(),
    from: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    limit: vi.fn(),
  };
  const database = {
    select: (...args: unknown[]) => {
      calls.select(...args);
      return {
        from: (...a: unknown[]) => {
          calls.from(...a);
          return {
            where: (...b: unknown[]) => {
              calls.where(...b);
              return {
                orderBy: (...c: unknown[]) => {
                  calls.orderBy(...c);
                  return {
                    limit: (n: number) => {
                      calls.limit(n);
                      return Promise.resolve(rows);
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
  return { database: database as never, calls };
}

const renderedOrder = (calls: ReturnType<typeof fakeDb>["calls"]) =>
  (calls.orderBy.mock.calls[0] as SQL[]).map((o) => render(o).sql);

describe("landingStatusId", () => {
  it("orders the todo role first, then OPEN, then board order, in one select", async () => {
    const { database, calls } = fakeDb([{ id: "st-todo" }]);

    const id = await landingStatusId(database, "list-1");

    expect(id).toBe("st-todo");
    expect(calls.select).toHaveBeenCalledTimes(1);
    expect(renderedOrder(calls)).toEqual([
      `case when "list_status"."role" = 'todo' then 0 when "list_status"."type" = 'OPEN' then 1 else 2 end`,
      `"list_status"."order_index" asc`,
      `"list_status"."id" collate "C"`,
    ]);
    expect(calls.limit).toHaveBeenCalledWith(1);
  });

  it("is bound to the list and takes no other filter", async () => {
    const { database, calls } = fakeDb([]);

    await landingStatusId(database, "list-1");

    const where = render(calls.where.mock.calls[0][0] as SQL);
    expect(where.sql).toBe(`"list_status"."list_id" = $1`);
    expect(where.params).toEqual(["list-1"]);
  });

  it("returns null for a list with no statuses", async () => {
    const { database } = fakeDb([]);
    expect(await landingStatusId(database, "list-1")).toBeNull();
  });
});

describe("doneStatusId", () => {
  it("orders the done role first among CLOSED statuses, in one select", async () => {
    const { database, calls } = fakeDb([{ id: "st-done" }]);

    const id = await doneStatusId(database, "list-1");

    expect(id).toBe("st-done");
    expect(calls.select).toHaveBeenCalledTimes(1);
    expect(renderedOrder(calls)).toEqual([
      `case when "list_status"."role" = 'done' then 0 else 1 end`,
      `"list_status"."order_index" asc`,
      `"list_status"."id" collate "C"`,
    ]);
    expect(calls.limit).toHaveBeenCalledWith(1);
  });

  it("only looks at CLOSED statuses of the list", async () => {
    const { database, calls } = fakeDb([]);

    await doneStatusId(database, "list-1");

    const where = render(calls.where.mock.calls[0][0] as SQL);
    expect(where.sql).toBe(
      `("list_status"."list_id" = $1 and "list_status"."type" = $2)`
    );
    expect(where.params).toEqual(["list-1", "CLOSED"]);
  });

  it("returns null for a list with no CLOSED status", async () => {
    const { database } = fakeDb([]);
    expect(await doneStatusId(database, "list-1")).toBeNull();
  });
});

describe("doneStatus", () => {
  it("is the same pick as doneStatusId, with the status name and role", async () => {
    const { database, calls } = fakeDb([
      { id: "st-done", name: "Done", role: "done" },
    ]);

    expect(await doneStatus(database, "list-1")).toEqual({
      id: "st-done",
      name: "Done",
      role: "done",
    });
    expect(calls.select).toHaveBeenCalledTimes(1);
    expect(renderedOrder(calls)[0]).toBe(
      `case when "list_status"."role" = 'done' then 0 else 1 end`
    );
  });

  it("returns the role, so a caller can refuse a cancelled fallback", async () => {
    const { database } = fakeDb([
      { id: "st-x", name: "Cancelled", role: "cancelled" },
    ]);
    expect(await doneStatus(database, "list-1")).toEqual({
      id: "st-x",
      name: "Cancelled",
      role: "cancelled",
    });
  });

  it("gives a null role when the status has none", async () => {
    const { database } = fakeDb([{ id: "st-y", name: "Shipped", role: null }]);
    expect(await doneStatus(database, "list-1")).toEqual({
      id: "st-y",
      name: "Shipped",
      role: null,
    });
  });

  it("returns null for a list with no CLOSED status", async () => {
    const { database } = fakeDb([]);
    expect(await doneStatus(database, "list-1")).toBeNull();
  });

  it("by default the CLOSED fallback may be a cancelled status", async () => {
    const { database, calls } = fakeDb([]);
    await doneStatus(database, "list-1");
    expect(render(calls.where.mock.calls[0][0]).sql).not.toContain("cancelled");
  });

  it("with excludeCancelled, a cancelled status is not a candidate; one without a role still is", async () => {
    const { database, calls } = fakeDb([
      { id: "st-z", name: "Shipped", role: null },
    ]);

    expect(
      await doneStatus(database, "list-1", { excludeCancelled: true })
    ).toEqual({ id: "st-z", name: "Shipped", role: null });

    const where = render(calls.where.mock.calls[0][0]);
    expect(where.sql).toContain(
      `("list_status"."role" is null or "list_status"."role" <> $`
    );
    expect(where.params).toEqual(["list-1", "CLOSED", "cancelled"]);
    // The done role still wins the order.
    expect(renderedOrder(calls)[0]).toBe(
      `case when "list_status"."role" = 'done' then 0 else 1 end`
    );
  });
});

describe("statusIdByRole", () => {
  it("statusIdByRole renders where role = ? order by order_index, id collate C", async () => {
    const { database, calls } = fakeDb([{ id: "st-cancelled" }]);

    const id = await statusIdByRole(database, "list-1", "cancelled");

    expect(id).toBe("st-cancelled");
    expect(calls.select).toHaveBeenCalledTimes(1);
    const where = render(calls.where.mock.calls[0][0] as SQL);
    expect(where.sql).toBe(
      `("list_status"."list_id" = $1 and "list_status"."role" = $2)`
    );
    expect(where.params).toEqual(["list-1", "cancelled"]);
    expect(renderedOrder(calls)).toEqual([
      `"list_status"."order_index" asc`,
      `"list_status"."id" collate "C"`,
    ]);
    expect(calls.limit).toHaveBeenCalledWith(1);
  });

  it("returns null when the list has no status with that role", async () => {
    const { database } = fakeDb([]);
    expect(await statusIdByRole(database, "list-1", "done")).toBeNull();
  });
});
