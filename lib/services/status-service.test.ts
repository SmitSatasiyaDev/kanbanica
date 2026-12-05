import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  eq: vi.fn(),
  and: vi.fn(),
}));

// Record the conditions the service builds; the real builders still run. The
// shared db mock never evaluates WHERE, so SQL-only guards are asserted here.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.and.mockImplementation(actual.and);
  return { ...actual, eq: h.eq, and: h.and };
});

vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));

import { list, listStatus } from "@/db/schema";
import { db } from "@/lib/db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";
import { READ_ONLY_ERROR, webActor } from "@/lib/services/actor";
import {
  COPY_SOURCE_NO_CLOSED,
  COPY_SOURCE_NO_LIST,
  COPY_SOURCE_NOT_FOUND,
  createStatus,
  DASHBOARD_CATEGORY_BY_TYPE,
  DEFAULT_STATUSES,
  deleteStatus,
  INVALID_STATUS_VALUE_ERROR,
  LAST_CLOSED_STATUS_ERROR,
  listStatuses,
  reorderStatuses,
  STATUS_ORDER_MISMATCH_ERROR,
  STATUS_USED_BY_HIDDEN_TASKS_ERROR,
  statusRowsFor,
  statusSeedsFromProject,
  updateStatus,
} from "@/lib/services/status-service";
import { ROLE_TYPE_ERRORS } from "@/lib/status-templates";
import { authz, dbState, listRow, statusRow } from "@/test/authz-mock";

const web = webActor({
  user: { id: "u1", name: "Dana", email: "d@x.io" },
});
const mcp: Actor = { ...web, source: "mcp", tokenId: "tok" };
const mcpRead: Actor = { ...mcp, scope: "read" };
const agentWith = (
  grants: Record<string, "view" | "edit" | "full_access">
): Actor => ({
  ...mcp,
  agent: { id: "ag-1", name: "Bot", image: null, workspaceId: "ws-1", grants },
});

const ownList = () =>
  listRow({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" });
const ownStatus = (type: "OPEN" | "ACTIVE" | "CLOSED" = "OPEN") =>
  statusRow({
    workspaceId: "ws-1",
    spaceId: "space-A",
    listId: "list-A",
    statusId: "st-A",
    type,
  });
const viewRow = (o: Record<string, unknown> = {}) => ({
  id: "st-A",
  name: "Todo",
  color: "#6B7280",
  type: "OPEN",
  dashboardCategory: "OPEN",
  orderIndex: 1000,
  role: null,
  ...o,
});

// The row the list-row lock select returns while the list exists.
const lockedList = () => [
  { id: "list-A", isArchived: false, spaceIsArchived: false },
];

// The status's row as read under the lock (its current type and role, not the
// ones the context lookup saw before the lock). Without a role the row has no
// `role` key at all, as the older fixtures queue it.
const currentStatus = (
  type: "OPEN" | "ACTIVE" | "CLOSED",
  role?: string | null
) => [role === undefined ? { type } : { type, role }];

// The list-row lock is the first select inside the transaction, nothing but
// the context lookup runs before it, and every select after it (the rule
// checks) runs on the transaction handle. That is what makes parallel status
// changes on one list take turns.
function expectListLockedFirst() {
  const first = dbState.selectLog.findIndex((s) => s.inTx);
  expect(first).toBe(1);
  const inTx = dbState.selectLog.slice(first);
  expect(inTx.every((s) => s.inTx)).toBe(true);
  expect(inTx[0].table === list).toBe(true);
  expect(inTx[0].lock).toBe("no key update");
  expect(inTx.slice(1).filter((s) => s.lock)).toEqual([]);
}

// True when some and(...) call holds both eq(listStatus.id, statusId) and
// eq(listStatus.listId, listId): the write is bound to the authorized list.
function hasAndOfIdAndList(statusId: string, listId: string): boolean {
  const eqResults = (col: unknown, val: string) =>
    h.eq.mock.calls.flatMap((args, i) =>
      args[0] === col && args[1] === val ? [h.eq.mock.results[i].value] : []
    );
  const idEq = eqResults(listStatus.id, statusId);
  const listEq = eqResults(listStatus.listId, listId);
  return h.and.mock.calls.some(
    (args) =>
      idEq.some((r) => args.includes(r)) && listEq.some((r) => args.includes(r))
  );
}

beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.mocked(refreshWorkspace).mockReset();
  h.eq.mockClear();
  h.and.mockClear();
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/space-A": "full_access" };
  authz.spaces = { "space-A": "ws-1" };
});

describe("statusRowsFor", () => {
  it("gives every seed its own id and the list id, in order", () => {
    const rows = statusRowsFor("list-A", DEFAULT_STATUSES);

    expect(rows.map((r) => r.name)).toEqual([
      "Todo",
      "In Progress",
      "Review",
      "Done",
    ]);
    expect(rows.every((r) => r.listId === "list-A")).toBe(true);
    expect(new Set(rows.map((r) => r.id)).size).toBe(4);
  });

  it("writes each seed's role", () => {
    const rows = statusRowsFor("list-A", DEFAULT_STATUSES);

    expect(rows.map((r) => r.role)).toEqual([
      "todo",
      "in_progress",
      "in_review",
      "done",
    ]);
  });
});

describe("listStatuses", () => {
  it("returns the list's statuses for a viewer", async () => {
    authz.perms = { "ws-1/space-A": "view" };
    const rows = [viewRow(), viewRow({ id: "st-B", name: "Done" })];
    dbState.selectQueue.push([ownList()], rows);

    const res = await listStatuses(web, "list-A");

    expect(res).toEqual({
      ok: true,
      workspaceId: "ws-1",
      listId: "list-A",
      statuses: rows,
    });
  });

  it("hides a list in another workspace", async () => {
    dbState.selectQueue.push([listRow()]);

    const res = await listStatuses(web, "list-V");

    expect(res).toEqual({ error: "List not found" });
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("GUEST over MCP gets not found despite full access", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push([ownList()], [viewRow()]);

    const res = await listStatuses(mcp, "list-A");

    expect(res).toEqual({ error: "List not found" });
  });

  it("token restricted to another workspace gets not found", async () => {
    dbState.selectQueue.push([ownList()], [viewRow()]);

    const res = await listStatuses({ ...mcp, workspaceId: "ws-9" }, "list-A");

    expect(res).toEqual({ error: "List not found" });
  });

  it("an agent sees the statuses only of a project it holds a grant on", async () => {
    dbState.selectQueue.push([ownList()]);
    const denied = await listStatuses(
      agentWith({ "space-other": "full_access" }),
      "list-A"
    );
    expect(denied).toEqual({ error: "List not found" });

    dbState.selectQueue.push([ownList()], [viewRow()]);
    const allowed = await listStatuses(
      agentWith({ "space-A": "view" }),
      "list-A"
    );
    expect(allowed).toMatchObject({ ok: true, listId: "list-A" });
  });
});

describe("createStatus", () => {
  const input = { name: "QA", color: "#112233", type: "OPEN" as const };

  it("refuses a read token before any query", async () => {
    const res = await createStatus(mcpRead, "list-A", input);

    expect(res).toEqual({ error: READ_ONLY_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("needs Full Access", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue.push([ownList()]);

    const res = await createStatus(web, "list-A", input);

    expect(res).toEqual({ error: "You need Full Access to manage statuses" });
    expect(dbState.writes).toEqual([]);
  });

  it("GUEST over MCP gets not found despite full access", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push([ownList()]);

    const res = await createStatus(mcp, "list-A", input);

    expect(res).toEqual({ error: "List not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("inserts one normalized status and refreshes", async () => {
    // Todo, Doing, Review: a new ACTIVE status goes right after Review.
    dbState.selectQueue.push(
      [ownList()],
      lockedList(),
      [],
      [
        viewRow({ id: "st-1", orderIndex: 1000 }),
        viewRow({ id: "st-2", type: "ACTIVE", orderIndex: 2000 }),
        viewRow({ id: "st-3", type: "ACTIVE", orderIndex: 3000 }),
      ]
    );

    const res = await createStatus(web, "list-A", {
      name: " QA ",
      color: "f80",
      type: "ACTIVE",
    });

    expectListLockedFirst();
    expect(dbState.selectLog).toHaveLength(4);
    expect(dbState.writes).toHaveLength(1);
    const [write] = dbState.writes;
    expect(write.op).toBe("insert");
    expect(write.table).toBe(listStatus);
    expect(write.args).toEqual([
      "values",
      {
        id: expect.any(String),
        listId: "list-A",
        name: "QA",
        color: "#FF8800",
        type: "ACTIVE",
        dashboardCategory: "OPEN",
        orderIndex: 4000,
        role: null,
      },
    ]);
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
    expect(res).toMatchObject({
      ok: true,
      workspaceId: "ws-1",
      listId: "list-A",
      status: { name: "QA", color: "#FF8800", orderIndex: 4000 },
    });
  });

  it("duplicate ignores case and spaces", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), [{ id: "st-x" }]);

    const res = await createStatus(web, "list-A", {
      ...input,
      name: "done ",
    });

    expect(res).toEqual({
      error: "A group named “done” already exists in this list",
      code: "DUPLICATE_NAME",
    });
    expectListLockedFirst();
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("answers List not found when the list is gone under the lock", async () => {
    dbState.selectQueue.push([ownList()], []);

    const res = await createStatus(web, "list-A", input);

    expect(res).toEqual({ error: "List not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("rejects a color that is not hex", async () => {
    dbState.selectQueue.push([ownList()]);

    const res = await createStatus(web, "list-A", {
      ...input,
      color: "blue",
    });

    expect(res).toEqual({ error: "Color must be a hex value like #3B82F6" });
    expect(dbState.writes).toEqual([]);
  });
});

describe("updateStatus", () => {
  it("an edit grant is not enough for an agent although the owner has full access", async () => {
    dbState.selectQueue.push([ownStatus()]);

    const res = await updateStatus(agentWith({ "space-A": "edit" }), "st-A", {
      name: "Renamed",
    });

    expect(res).toEqual({ error: "You need Full Access to manage statuses" });
    expect(dbState.writes).toEqual([]);
  });

  it("hides a status in another workspace", async () => {
    dbState.selectQueue.push([statusRow()]);

    const res = await updateStatus(web, "status-V", { name: "x" });

    expect(res).toEqual({ error: "Status not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("refuses to change the last CLOSED status", async () => {
    dbState.selectQueue.push(
      [ownStatus("CLOSED")],
      lockedList(),
      currentStatus("CLOSED"),
      [{ remaining: 0 }]
    );

    const res = await updateStatus(web, "st-A", { type: "OPEN" });

    expect(res).toEqual({ error: LAST_CLOSED_STATUS_ERROR });
    expectListLockedFirst();
    expect(dbState.writes).toEqual([]);
  });

  it("uses the type read under the lock: refuses when it turned CLOSED after the first read", async () => {
    // The context lookup (before the lock) saw OPEN; by the time the lock is
    // held another request made the status CLOSED and it is the only one.
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("CLOSED"),
      [{ remaining: 0 }]
    );

    const res = await updateStatus(web, "st-A", { type: "ACTIVE" });

    expect(res).toEqual({ error: LAST_CLOSED_STATUS_ERROR });
    expect(dbState.writes).toEqual([]);
  });

  it("uses the type read under the lock: skips the check when it is no longer CLOSED", async () => {
    dbState.selectQueue.push(
      [ownStatus("CLOSED")],
      lockedList(),
      currentStatus("OPEN"),
      board(),
      [viewRow({ type: "ACTIVE" })]
    );

    const res = await updateStatus(web, "st-A", { type: "ACTIVE" });

    expect(res).toMatchObject({ ok: true, status: { type: "ACTIVE" } });
    // The status row, then Doing and Todo swap places so Todo, now ACTIVE,
    // sits after the existing ACTIVE status.
    expect(dbState.writes).toHaveLength(3);
  });

  it("answers Status not found when the status is gone under the lock", async () => {
    dbState.selectQueue.push([ownStatus("OPEN")], lockedList(), []);

    const res = await updateStatus(web, "st-A", { color: "#000000" });

    expect(res).toEqual({ error: "Status not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("allows it when another CLOSED status exists", async () => {
    dbState.selectQueue.push(
      [ownStatus("CLOSED")],
      lockedList(),
      currentStatus("CLOSED"),
      [{ remaining: 1 }],
      board(),
      [viewRow({ type: "OPEN" })]
    );

    const res = await updateStatus(web, "st-A", { type: "OPEN" });

    expectListLockedFirst();
    expect(res).toMatchObject({
      ok: true,
      workspaceId: "ws-1",
      listId: "list-A",
      status: { id: "st-A", type: "OPEN" },
    });
    expect(dbState.writes).toHaveLength(1);
    expect(dbState.writes[0].op).toBe("update");
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("binds the update to the authorized list", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [viewRow({ color: "#000000" })]
    );

    await updateStatus(web, "st-A", { color: "#000000" });

    expect(hasAndOfIdAndList("st-A", "list-A")).toBe(true);
  });

  it("rejects a rename to another status's name", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [{ id: "st-x" }]
    );

    const res = await updateStatus(web, "st-A", { name: "Done" });

    expect(res).toEqual({
      error: "A group named “Done” already exists in this list",
      code: "DUPLICATE_NAME",
    });
    expectListLockedFirst();
    expect(dbState.writes).toEqual([]);
  });

  it("checks a rename under the lock before writing it", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [],
      [viewRow({ name: "Backlog" })]
    );

    const res = await updateStatus(web, "st-A", { name: " Backlog " });

    expectListLockedFirst();
    expect(dbState.selectLog).toHaveLength(5);
    expect(res).toMatchObject({ ok: true, status: { name: "Backlog" } });
  });

  it("answers Status not found when the list is gone under the lock", async () => {
    dbState.selectQueue.push([ownStatus("OPEN")], []);

    const res = await updateStatus(web, "st-A", { color: "#000000" });

    expect(res).toEqual({ error: "Status not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("deleteStatus", () => {
  it("refuses a read token", async () => {
    const res = await deleteStatus(mcpRead, "st-A");

    expect(res).toEqual({ error: READ_ONLY_ERROR });
    expect(dbState.writes).toEqual([]);
  });

  it("hides a status in another workspace", async () => {
    dbState.selectQueue.push([statusRow()]);

    const res = await deleteStatus(web, "status-V");

    expect(res).toEqual({ error: "Status not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("GUEST over MCP gets not found despite full access", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push([ownStatus("OPEN")]);

    const res = await deleteStatus(mcp, "st-A");

    expect(res).toEqual({ error: "Status not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("refuses while active tasks use it", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [{ n: 2 }]
    );

    const res = await deleteStatus(web, "st-A");

    expect(res).toEqual({
      error: "Reassign or delete the 2 task(s) using this status first",
      code: "STATUS_IN_USE",
      taskCount: 2,
    });
    expectListLockedFirst();
    expect(dbState.writes).toEqual([]);
  });

  it("refuses when only archived or trashed tasks use it", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [{ n: 0 }],
      [{ n: 1 }]
    );

    const res = await deleteStatus(web, "st-A");

    expect(res).toEqual({ error: STATUS_USED_BY_HIDDEN_TASKS_ERROR });
    expect(dbState.writes).toEqual([]);
  });

  it("refuses to delete the last CLOSED status", async () => {
    dbState.selectQueue.push(
      [ownStatus("CLOSED")],
      lockedList(),
      currentStatus("CLOSED"),
      [{ n: 0 }],
      [{ n: 0 }],
      [{ remaining: 0 }]
    );

    const res = await deleteStatus(web, "st-A");

    expect(res).toEqual({ error: LAST_CLOSED_STATUS_ERROR });
    expectListLockedFirst();
    expect(dbState.writes).toEqual([]);
  });

  it("uses the type read under the lock: refuses when it turned CLOSED after the first read", async () => {
    // The context lookup (before the lock) saw OPEN; by the time the lock is
    // held another request made the status CLOSED and it is the only one.
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("CLOSED"),
      [{ n: 0 }],
      [{ n: 0 }],
      [{ remaining: 0 }]
    );

    const res = await deleteStatus(web, "st-A");

    expect(res).toEqual({ error: LAST_CLOSED_STATUS_ERROR });
    expect(dbState.writes).toEqual([]);
  });

  it("uses the type read under the lock: skips the check when it is no longer CLOSED", async () => {
    dbState.selectQueue.push(
      [ownStatus("CLOSED")],
      lockedList(),
      currentStatus("OPEN"),
      [{ n: 0 }],
      [{ n: 0 }]
    );

    const res = await deleteStatus(web, "st-A");

    expect(res).toMatchObject({ ok: true, statusId: "st-A" });
    expect(dbState.writes).toHaveLength(1);
  });

  it("answers Status not found when the status is gone under the lock", async () => {
    dbState.selectQueue.push([ownStatus("OPEN")], lockedList(), []);

    const res = await deleteStatus(web, "st-A");

    expect(res).toEqual({ error: "Status not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("answers Status not found when the list is gone under the lock", async () => {
    dbState.selectQueue.push([ownStatus("OPEN")], []);

    const res = await deleteStatus(web, "st-A");

    expect(res).toEqual({ error: "Status not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("deletes the last OPEN status like the web does", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [{ n: 0 }],
      [{ n: 0 }]
    );

    const res = await deleteStatus(web, "st-A");

    expectListLockedFirst();
    expect(res).toEqual({
      ok: true,
      workspaceId: "ws-1",
      listId: "list-A",
      statusId: "st-A",
    });
    expect(dbState.writes).toHaveLength(1);
    expect(dbState.writes[0].op).toBe("delete");
    expect(dbState.writes[0].table).toBe(listStatus);
    expect(hasAndOfIdAndList("st-A", "list-A")).toBe(true);
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });
});

describe("a token restricted to another workspace gets not found", () => {
  const restricted: Actor = { ...mcp, workspaceId: "ws-9" };

  it("createStatus answers List not found", async () => {
    dbState.selectQueue.push([ownList()]);
    expect(
      await createStatus(restricted, "list-A", {
        name: "QA",
        color: "#112233",
        type: "OPEN",
      })
    ).toEqual({ error: "List not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("updateStatus answers Status not found", async () => {
    dbState.selectQueue.push([ownStatus("OPEN")]);
    expect(await updateStatus(restricted, "st-A", { name: "QA" })).toEqual({
      error: "Status not found",
    });
    expect(dbState.writes).toEqual([]);
  });

  it("deleteStatus answers Status not found", async () => {
    dbState.selectQueue.push([ownStatus("OPEN")]);
    expect(await deleteStatus(restricted, "st-A")).toEqual({
      error: "Status not found",
    });
    expect(dbState.writes).toEqual([]);
  });
});

describe("updateStatus refuses a read token", () => {
  it("before any query", async () => {
    const res = await updateStatus(mcpRead, "st-A", { name: "QA" });

    expect(res).toEqual({ error: READ_ONLY_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });
});

describe("status values are checked before the transaction", () => {
  it("the error names the role as well as the type and category", () => {
    expect(INVALID_STATUS_VALUE_ERROR).toBe(
      "The status type, dashboard category or role is not valid."
    );
  });

  const bad = (over: Record<string, unknown>) =>
    ({ name: "QA", color: "#112233", type: "OPEN", ...over }) as never;

  it("createStatus refuses an unknown type or dashboard category", async () => {
    dbState.selectQueue.push([ownList()]);
    expect(await createStatus(web, "list-A", bad({ type: "BOGUS" }))).toEqual({
      error: INVALID_STATUS_VALUE_ERROR,
    });

    dbState.selectQueue.push([ownList()]);
    expect(
      await createStatus(web, "list-A", bad({ dashboardCategory: "BOGUS" }))
    ).toEqual({ error: INVALID_STATUS_VALUE_ERROR });

    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("updateStatus refuses an unknown type or dashboard category", async () => {
    dbState.selectQueue.push([ownStatus("OPEN")]);
    expect(await updateStatus(web, "st-A", bad({ type: "BOGUS" }))).toEqual({
      error: INVALID_STATUS_VALUE_ERROR,
    });

    dbState.selectQueue.push([ownStatus("OPEN")]);
    expect(
      await updateStatus(web, "st-A", { dashboardCategory: "BOGUS" } as never)
    ).toEqual({ error: INVALID_STATUS_VALUE_ERROR });

    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("a patch without a type or category passes the guard", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [viewRow({ color: "#000000" })]
    );
    expect(await updateStatus(web, "st-A", { color: "#000000" })).toMatchObject(
      { ok: true }
    );
  });
});

describe("updateStatus type change recomputes the dashboard category", () => {
  const setOf = () => {
    const [write] = dbState.writes;
    return write.args[write.args.indexOf("set") + 1] as Record<string, unknown>;
  };

  it.each([
    ["ACTIVE", "WORKING"],
    ["CLOSED", "COMPLETED"],
  ] as const)("type %s without a category sets %s", async (type, category) => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      // A changed type also reads the board to move the status to its group.
      board(),
      [viewRow({ type, dashboardCategory: category })]
    );

    await updateStatus(web, "st-A", { type });

    expect(setOf()).toMatchObject({ type, dashboardCategory: category });
    expect(DASHBOARD_CATEGORY_BY_TYPE[type]).toBe(category);
  });

  it.each(["OPEN", "ACTIVE", "CLOSED"] as const)(
    "the type %s it already has leaves the category alone",
    async (type) => {
      // A REVIEW status of type ACTIVE must stay REVIEW when a client resends
      // its current type with another change.
      dbState.selectQueue.push(
        [ownStatus(type)],
        lockedList(),
        currentStatus(type),
        // No other status has the name.
        [],
        [viewRow({ type, name: "QA", dashboardCategory: "REVIEW" })]
      );

      await updateStatus(web, "st-A", { name: "QA", type });

      expect(setOf()).toMatchObject({ name: "QA", type });
      expect(setOf()).not.toHaveProperty("dashboardCategory");
    }
  );

  it("the type it already has still honors an explicit category", async () => {
    dbState.selectQueue.push(
      [ownStatus("ACTIVE")],
      lockedList(),
      currentStatus("ACTIVE"),
      [viewRow({ type: "ACTIVE", dashboardCategory: "REVIEW" })]
    );

    await updateStatus(web, "st-A", {
      type: "ACTIVE",
      dashboardCategory: "REVIEW",
    });

    expect(setOf()).toMatchObject({ dashboardCategory: "REVIEW" });
  });

  it("an explicit category wins over the one the type implies", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      board(),
      [viewRow({ type: "ACTIVE", dashboardCategory: "REVIEW" })]
    );

    await updateStatus(web, "st-A", {
      type: "ACTIVE",
      dashboardCategory: "REVIEW",
    });

    expect(setOf()).toMatchObject({
      type: "ACTIVE",
      dashboardCategory: "REVIEW",
    });
  });

  it("a patch without a type leaves the category alone", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [viewRow({ color: "#000000" })]
    );

    await updateStatus(web, "st-A", { color: "#000000" });

    expect(setOf()).not.toHaveProperty("dashboardCategory");
  });
});

describe("archived lists and projects refuse status changes", () => {
  const archivedList = () => ({ ...ownList(), isArchived: true });
  const inArchivedProject = () => ({ ...ownList(), spaceIsArchived: true });
  const archivedStatusList = () => ({ ...ownStatus("OPEN"), isArchived: true });
  const archivedStatusProject = () => ({
    ...ownStatus("OPEN"),
    spaceIsArchived: true,
  });
  const input = { name: "QA", color: "#112233", type: "OPEN" as const };

  it.each([
    ["an archived list", archivedList],
    ["an archived project", inArchivedProject],
  ])("createStatus on %s answers List not found", async (_label, row) => {
    dbState.selectQueue.push([row()]);
    expect(await createStatus(web, "list-A", input)).toEqual({
      error: "List not found",
    });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it.each([
    ["an archived list", archivedStatusList],
    ["an archived project", archivedStatusProject],
  ])(
    "updateStatus on a status of %s answers Status not found",
    async (_label, row) => {
      dbState.selectQueue.push([row()]);
      expect(await updateStatus(web, "st-A", { color: "#000000" })).toEqual({
        error: "Status not found",
      });
      expect(db.transaction).not.toHaveBeenCalled();
      expect(dbState.writes).toEqual([]);
    }
  );

  it.each([
    ["an archived list", archivedStatusList],
    ["an archived project", archivedStatusProject],
  ])(
    "deleteStatus on a status of %s answers Status not found",
    async (_label, row) => {
      dbState.selectQueue.push([row()]);
      expect(await deleteStatus(web, "st-A")).toEqual({
        error: "Status not found",
      });
      expect(db.transaction).not.toHaveBeenCalled();
      expect(dbState.writes).toEqual([]);
    }
  );

  it("a permission failure on an archived list still reports the permission", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue.push([archivedList()]);
    expect(await createStatus(web, "list-A", input)).toEqual({
      error: "You need Full Access to manage statuses",
    });
  });

  // The context lookup runs before the call waits for the list lock. A list
  // archived during that wait must get no further change, so the lock select
  // reports the flags again and the refusal repeats there.
  describe("a list archived while the call waits for the lock", () => {
    const lockedArchivedList = () => [
      { id: "list-A", isArchived: true, spaceIsArchived: false },
    ];
    const lockedArchivedProject = () => [
      { id: "list-A", isArchived: false, spaceIsArchived: true },
    ];

    it.each([
      ["list", lockedArchivedList],
      ["project", lockedArchivedProject],
    ])("createStatus refuses when the %s was archived", async (_l, locked) => {
      dbState.selectQueue.push([ownList()], locked());
      expect(await createStatus(web, "list-A", input)).toEqual({
        error: "List not found",
      });
      expect(dbState.writes).toEqual([]);
      expect(refreshWorkspace).not.toHaveBeenCalled();
    });

    it.each([
      ["list", lockedArchivedList],
      ["project", lockedArchivedProject],
    ])("updateStatus refuses when the %s was archived", async (_l, locked) => {
      // The rows after the lock would let the change through if the lock
      // select did not refuse it.
      dbState.selectQueue.push(
        [ownStatus("OPEN")],
        locked(),
        currentStatus("OPEN"),
        [viewRow({ color: "#000000" })]
      );
      expect(await updateStatus(web, "st-A", { color: "#000000" })).toEqual({
        error: "Status not found",
      });
      expect(dbState.writes).toEqual([]);
      expect(refreshWorkspace).not.toHaveBeenCalled();
    });

    it.each([
      ["list", lockedArchivedList],
      ["project", lockedArchivedProject],
    ])("deleteStatus refuses when the %s was archived", async (_l, locked) => {
      dbState.selectQueue.push(
        [ownStatus("OPEN")],
        locked(),
        currentStatus("OPEN"),
        [{ n: 0 }]
      );
      expect(await deleteStatus(web, "st-A")).toEqual({
        error: "Status not found",
      });
      expect(dbState.writes).toEqual([]);
      expect(refreshWorkspace).not.toHaveBeenCalled();
    });

    it.each([
      ["list", lockedArchivedList],
      ["project", lockedArchivedProject],
    ])(
      "reorderStatuses refuses when the %s was archived",
      async (_l, locked) => {
        dbState.selectQueue.push([ownList()], locked());
        expect(
          await reorderStatuses(web, {
            listId: "list-A",
            statusIds: ["st-A", "st-B", "st-C"],
          })
        ).toEqual({ error: "List not found" });
        expect(dbState.writes).toEqual([]);
        expect(refreshWorkspace).not.toHaveBeenCalled();
      }
    );
  });
});

// The list's statuses as the lock-holding transaction reads them, in board order.
const board = () => [
  viewRow({ id: "st-A", name: "Todo", orderIndex: 1000 }),
  viewRow({ id: "st-B", name: "Doing", type: "ACTIVE", orderIndex: 2000 }),
  viewRow({ id: "st-C", name: "Done", type: "CLOSED", orderIndex: 3000 }),
];
const writtenSet = (write: { args: unknown[] }) =>
  write.args[write.args.indexOf("set") + 1] as Record<string, unknown>;

describe("reorderStatuses", () => {
  const order = (...ids: string[]) => ({ listId: "list-A", statusIds: ids });

  it("refuses a read token before any query", async () => {
    const res = await reorderStatuses(mcpRead, order("st-A"));

    expect(res).toEqual({ error: READ_ONLY_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("needs Full Access and keeps the web message", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue.push([ownList()]);

    const res = await reorderStatuses(web, order("st-A", "st-B", "st-C"));

    expect(res).toEqual({ error: "You need Full Access to reorder statuses" });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it.each([
    ["a list in another workspace", () => [listRow()]],
    ["an archived list", () => [{ ...ownList(), isArchived: true }]],
    [
      "a list in an archived project",
      () => [{ ...ownList(), spaceIsArchived: true }],
    ],
  ])("answers List not found for %s", async (_label, rows) => {
    dbState.selectQueue.push(rows());

    const res = await reorderStatuses(web, order("st-A"));

    expect(res).toEqual({ error: "List not found" });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("GUEST over MCP and a token restricted elsewhere get not found", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push([ownList()]);
    expect(await reorderStatuses(mcp, order("st-A"))).toEqual({
      error: "List not found",
    });

    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push([ownList()]);
    expect(
      await reorderStatuses({ ...mcp, workspaceId: "ws-9" }, order("st-A"))
    ).toEqual({ error: "List not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("an agent needs a Full Access grant, and no grant means not found", async () => {
    dbState.selectQueue.push([ownList()]);
    expect(
      await reorderStatuses(
        agentWith({ "space-other": "full_access" }),
        order("st-A")
      )
    ).toEqual({ error: "List not found" });

    dbState.selectQueue.push([ownList()]);
    expect(
      await reorderStatuses(agentWith({ "space-A": "edit" }), order("st-A"))
    ).toEqual({ error: "You need Full Access to reorder statuses" });

    dbState.selectQueue.push([ownList()], lockedList(), board());
    expect(
      await reorderStatuses(
        agentWith({ "space-A": "full_access" }),
        order("st-C", "st-B", "st-A")
      )
    ).toMatchObject({ ok: true, listId: "list-A" });
  });

  it("takes the list lock first, then reads the statuses on the transaction handle", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), board());

    await reorderStatuses(web, order("st-C", "st-A", "st-B"));

    expectListLockedFirst();
    expect(dbState.selectLog).toHaveLength(3);
    expect(dbState.selectLog[2]).toMatchObject({
      table: listStatus,
      inTx: true,
    });
  });

  it.each([
    ["a missing id", ["st-A", "st-B"]],
    ["an extra id", ["st-A", "st-B", "st-C", "st-X"]],
    ["a foreign id in place of one", ["st-A", "st-B", "st-X"]],
    ["a duplicate id", ["st-A", "st-A", "st-B", "st-C"]],
    ["a duplicate id with the right length", ["st-A", "st-A", "st-C"]],
    ["no ids", []],
  ])("refuses %s and writes nothing", async (_label, ids) => {
    dbState.selectQueue.push([ownList()], lockedList(), board());

    const res = await reorderStatuses(web, order(...ids));

    expect(res).toEqual({ error: STATUS_ORDER_MISMATCH_ERROR });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("answers List not found when the list is gone under the lock", async () => {
    dbState.selectQueue.push([ownList()], []);

    const res = await reorderStatuses(web, order("st-A"));

    expect(res).toEqual({ error: "List not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("renumbers 1000, 2000, ... bound to the list, and returns the new order", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), board());

    const res = await reorderStatuses(web, order("st-C", "st-A", "st-B"));

    // Every status moved, so every status is written.
    expect(dbState.writes).toHaveLength(3);
    expect(dbState.writes.every((w) => w.op === "update")).toBe(true);
    expect(dbState.writes.every((w) => w.table === listStatus)).toBe(true);
    expect(dbState.writes.map((w) => writtenSet(w).orderIndex).sort()).toEqual([
      1000, 2000, 3000,
    ]);
    for (const id of ["st-A", "st-B", "st-C"]) {
      expect(hasAndOfIdAndList(id, "list-A")).toBe(true);
    }
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
    expect(res).toMatchObject({
      ok: true,
      workspaceId: "ws-1",
      listId: "list-A",
    });
    if ("ok" in res) {
      expect(res.statuses.map((s) => [s.id, s.orderIndex])).toEqual([
        ["st-C", 1000],
        ["st-A", 2000],
        ["st-B", 3000],
      ]);
    }
  });

  it("writes only the statuses whose index changes", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), board());

    await reorderStatuses(web, order("st-A", "st-C", "st-B"));

    expect(dbState.writes).toHaveLength(2);
    expect(dbState.writes.map((w) => writtenSet(w).orderIndex).sort()).toEqual([
      2000, 3000,
    ]);
  });

  it("renumbers a list whose indexes had gaps, even when the order is unchanged", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), [
      viewRow({ id: "st-A", orderIndex: 10 }),
      viewRow({ id: "st-B", orderIndex: 20 }),
    ]);

    const res = await reorderStatuses(web, order("st-A", "st-B"));

    expect(dbState.writes.map((w) => writtenSet(w).orderIndex)).toEqual([
      1000, 2000,
    ]);
    expect(res).toMatchObject({ ok: true });
  });
});

describe("create_status and update_status position", () => {
  const input = { name: "QA", color: "#112233", type: "ACTIVE" as const };
  const createdAt = (res: unknown) =>
    (res as { status: { orderIndex: number } }).status.orderIndex;
  const orderOf = (w: { args: unknown[] }) => writtenSet(w).orderIndex;

  it("createStatus without a position goes to the end of its type group", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), [], board());

    const res = await createStatus(web, "list-A", input);

    // Todo (OPEN), Doing (ACTIVE), Done (CLOSED): a new ACTIVE goes after
    // Doing, and Done moves down one place.
    expect(createdAt(res)).toBe(3000);
    expect(dbState.writes).toHaveLength(2);
    expect(dbState.writes.slice(1).map(orderOf)).toEqual([4000]);
  });

  it("createStatus at a position inserts there and renumbers the rest", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), [], board());

    const res = await createStatus(web, "list-A", { ...input, position: 1 });

    expectListLockedFirst();
    expect(createdAt(res)).toBe(2000);
    const [insert, ...updates] = dbState.writes;
    expect(insert.op).toBe("insert");
    expect(updates.map(orderOf)).toEqual([3000, 4000]);
  });

  it("createStatus at position 0 pushes everything down", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), [], board());

    const res = await createStatus(web, "list-A", { ...input, position: 0 });

    expect(createdAt(res)).toBe(1000);
    expect(dbState.writes.slice(1).map(orderOf)).toEqual([2000, 3000, 4000]);
  });

  it("createStatus clamps a position past the end to the end", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), [], board());

    const res = await createStatus(web, "list-A", { ...input, position: 99 });

    expect(createdAt(res)).toBe(4000);
    // The rows before it already hold 1000, 2000, 3000: nothing to renumber.
    expect(dbState.writes).toHaveLength(1);
  });

  it("createStatus clamps a negative position to the start", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), [], board());

    const res = await createStatus(web, "list-A", { ...input, position: -5 });

    expect(createdAt(res)).toBe(1000);
  });

  it("createStatus into an empty list at any position gets 1000", async () => {
    dbState.selectQueue.push([ownList()], lockedList(), [], []);

    const res = await createStatus(web, "list-A", { ...input, position: 7 });

    expect(createdAt(res)).toBe(1000);
    expect(dbState.writes).toHaveLength(1);
  });

  it("updateStatus moves a status to a position and renumbers", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      board(),
      [viewRow({ id: "st-A", orderIndex: 3000 })]
    );

    const res = await updateStatus(web, "st-A", { position: 2 });

    expectListLockedFirst();
    expect(res).toMatchObject({ ok: true, status: { id: "st-A" } });
    const [main, ...moves] = dbState.writes;
    expect(main.op).toBe("update");
    // B and C slide up, A lands last: all three rows get a new index.
    expect(moves.map(orderOf).sort()).toEqual([1000, 2000, 3000]);
  });

  it("updateStatus clamps a position past the end and skips unchanged rows", async () => {
    dbState.selectQueue.push(
      [{ ...ownStatus("OPEN"), statusId: "st-C" }],
      lockedList(),
      currentStatus("OPEN"),
      board(),
      [viewRow({ id: "st-C", orderIndex: 3000 })]
    );

    await updateStatus(web, "st-C", { position: 99 });

    // C is already last: only the main update ran.
    expect(dbState.writes).toHaveLength(1);
  });

  it("updateStatus moves to the front and shifts the others", async () => {
    dbState.selectQueue.push(
      [{ ...ownStatus("OPEN"), statusId: "st-C" }],
      lockedList(),
      currentStatus("OPEN"),
      board(),
      [viewRow({ id: "st-C", orderIndex: 1000 })]
    );

    await updateStatus(web, "st-C", { position: 0 });

    // Order becomes C, A, B: every row changes index.
    expect(dbState.writes.slice(1).map(orderOf).sort()).toEqual([
      1000, 2000, 3000,
    ]);
  });

  it("updateStatus without a position makes no ordering query", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [viewRow({ color: "#000000" })]
    );

    await updateStatus(web, "st-A", { color: "#000000" });

    expect(dbState.selectLog).toHaveLength(4);
    expect(dbState.writes).toHaveLength(1);
  });
});

// A board whose rows have the given types, in that order, indexed 1000, 2000, ...
const boardOf = (...types: ("OPEN" | "ACTIVE" | "CLOSED")[]) =>
  types.map((type, i) =>
    viewRow({ id: `s${i}`, name: `S${i}`, type, orderIndex: (i + 1) * 1000 })
  );
const newStatus = (type: "OPEN" | "ACTIVE" | "CLOSED") => ({
  name: "New",
  color: "#112233",
  type,
});

describe("a new status goes to the end of its type group", () => {
  // [type of the new status, the board's types, the new status's index, the
  // indexes the old rows are rewritten to (only those that change)]
  it.each<
    [
      string,
      "OPEN" | "ACTIVE" | "CLOSED",
      ("OPEN" | "ACTIVE" | "CLOSED")[],
      number,
      number[],
    ]
  >([
    [
      "OPEN after the last OPEN",
      "OPEN",
      ["OPEN", "OPEN", "ACTIVE", "ACTIVE", "CLOSED", "CLOSED"],
      3000,
      [4000, 5000, 6000, 7000],
    ],
    [
      "ACTIVE after the last ACTIVE",
      "ACTIVE",
      ["OPEN", "OPEN", "ACTIVE", "ACTIVE", "CLOSED", "CLOSED"],
      5000,
      [6000, 7000],
    ],
    [
      "CLOSED at the end",
      "CLOSED",
      ["OPEN", "OPEN", "ACTIVE", "ACTIVE", "CLOSED", "CLOSED"],
      7000,
      [],
    ],
    [
      "OPEN into a list with no OPEN goes first",
      "OPEN",
      ["ACTIVE", "CLOSED"],
      1000,
      [2000, 3000],
    ],
    [
      "ACTIVE into a list with no ACTIVE goes after the last OPEN",
      "ACTIVE",
      ["OPEN", "OPEN", "CLOSED"],
      3000,
      [4000],
    ],
    [
      "ACTIVE into a list with no OPEN or ACTIVE goes first",
      "ACTIVE",
      ["CLOSED"],
      1000,
      [2000],
    ],
    [
      "CLOSED into a list with only OPEN goes last",
      "CLOSED",
      ["OPEN"],
      2000,
      [],
    ],
    ["any type into an empty list gets 1000", "ACTIVE", [], 1000, []],
  ])("%s", async (_label, type, types, index, shifted) => {
    dbState.selectQueue.push([ownList()], lockedList(), [], boardOf(...types));

    const res = await createStatus(web, "list-A", newStatus(type));

    expect((res as { status: { orderIndex: number } }).status.orderIndex).toBe(
      index
    );
    const [insert, ...updates] = dbState.writes;
    expect(insert.op).toBe("insert");
    expect(updates.map((w) => writtenSet(w).orderIndex)).toEqual(shifted);
  });

  it("an explicit position overrides the type group", async () => {
    dbState.selectQueue.push(
      [ownList()],
      lockedList(),
      [],
      boardOf("OPEN", "ACTIVE", "CLOSED")
    );

    const res = await createStatus(web, "list-A", {
      ...newStatus("CLOSED"),
      position: 0,
    });

    expect((res as { status: { orderIndex: number } }).status.orderIndex).toBe(
      1000
    );
  });

  it("renumbers rows that had gaps, so the list ends up 1000, 2000, ...", async () => {
    dbState.selectQueue.push(
      [ownList()],
      lockedList(),
      [],
      [
        viewRow({ id: "s0", type: "OPEN", orderIndex: 10 }),
        viewRow({ id: "s1", type: "CLOSED", orderIndex: 4000 }),
      ]
    );

    await createStatus(web, "list-A", newStatus("OPEN"));

    // s0 -> 1000, new -> 2000, s1 -> 3000 (inserted first, then the rewrites).
    expect(
      dbState.writes.slice(1).map((w) => writtenSet(w).orderIndex)
    ).toEqual([1000, 3000]);
  });
});

describe("a type change moves the status to the end of its new type group", () => {
  const change = async (
    from: "OPEN" | "ACTIVE" | "CLOSED",
    to: "OPEN" | "ACTIVE" | "CLOSED",
    types: ("OPEN" | "ACTIVE" | "CLOSED")[],
    statusId: string
  ) => {
    dbState.selectQueue.push(
      [{ ...ownStatus(from), statusId }],
      lockedList(),
      currentStatus(from),
      // The last-CLOSED check runs when a CLOSED status leaves CLOSED.
      ...(from === "CLOSED" ? [[{ remaining: 1 }]] : []),
      boardOf(...types),
      [viewRow({ id: statusId, type: to })]
    );
    await updateStatus(web, statusId, { type: to });
    // The first write is the status row itself; the rest renumber the board.
    return dbState.writes.slice(1).map((w) => [writtenSet(w).orderIndex]);
  };

  it("OPEN to CLOSED goes to the end", async () => {
    const rows = await change(
      "OPEN",
      "CLOSED",
      ["OPEN", "ACTIVE", "CLOSED"],
      "s0"
    );
    // Order becomes ACTIVE, CLOSED, OPEN: every row moves.
    expect(rows).toEqual([[1000], [2000], [3000]]);
  });

  it("OPEN to ACTIVE goes after the last ACTIVE", async () => {
    const rows = await change(
      "OPEN",
      "ACTIVE",
      ["OPEN", "ACTIVE", "CLOSED"],
      "s0"
    );
    // Order becomes ACTIVE, OPEN(moved), CLOSED: only the first two change.
    expect(rows).toEqual([[1000], [2000]]);
  });

  it("CLOSED to OPEN goes after the last OPEN", async () => {
    const rows = await change(
      "CLOSED",
      "OPEN",
      ["OPEN", "ACTIVE", "CLOSED", "CLOSED"],
      "s2"
    );
    // Order becomes OPEN, moved, ACTIVE, CLOSED: the first and last keep
    // their index, the moved one and the ACTIVE one swap places.
    expect(rows).toEqual([[2000], [3000]]);
  });

  it("a named position wins over the group rule", async () => {
    dbState.selectQueue.push(
      [{ ...ownStatus("OPEN"), statusId: "s0" }],
      lockedList(),
      currentStatus("OPEN"),
      boardOf("OPEN", "ACTIVE", "CLOSED"),
      [viewRow({ id: "s0", type: "CLOSED" })]
    );

    await updateStatus(web, "s0", { type: "CLOSED", position: 0 });

    // Position 0 keeps it first: nothing is renumbered.
    expect(dbState.writes).toHaveLength(1);
  });

  it("the same type, or no type, makes no ordering query", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [viewRow({ type: "OPEN" })]
    );

    await updateStatus(web, "st-A", { type: "OPEN" });

    expect(dbState.selectLog).toHaveLength(4);
    expect(dbState.writes).toHaveLength(1);
  });
});

describe("status roles", () => {
  const input = { name: "QA", color: "#112233", type: "ACTIVE" as const };
  const setOf = () => {
    const update = dbState.writes.find((w) => w.op === "update");
    return update ? writtenSet(update) : undefined;
  };

  describe("createStatus", () => {
    it("createStatus stores a fitting role", async () => {
      dbState.selectQueue.push([ownList()], lockedList(), [], boardOf());

      const res = await createStatus(web, "list-A", {
        ...input,
        role: "blocked",
      });

      const [insert] = dbState.writes;
      expect(insert.op).toBe("insert");
      expect(insert.args[1]).toMatchObject({ role: "blocked", type: "ACTIVE" });
      expect(res).toMatchObject({ ok: true, status: { role: "blocked" } });
    });

    it("createStatus without a role stores null", async () => {
      dbState.selectQueue.push([ownList()], lockedList(), [], boardOf());

      const res = await createStatus(web, "list-A", input);

      expect(dbState.writes[0].args[1]).toMatchObject({ role: null });
      expect(res).toMatchObject({ ok: true, status: { role: null } });
    });

    it("createStatus refuses done on an OPEN status with the CLOSED-type message", async () => {
      dbState.selectQueue.push([ownList()]);

      const res = await createStatus(web, "list-A", {
        ...input,
        type: "OPEN",
        role: "done",
      });

      // Keyed by the role's own type: done and cancelled need a CLOSED status.
      expect(res).toEqual({
        error: "The roles done and cancelled need a CLOSED status.",
      });
      expect(db.transaction).not.toHaveBeenCalled();
      expect(dbState.writes).toEqual([]);
      expect(refreshWorkspace).not.toHaveBeenCalled();
    });

    it.each([
      ["backlog", "CLOSED", "OPEN"],
      ["in_review", "OPEN", "ACTIVE"],
      ["cancelled", "ACTIVE", "CLOSED"],
    ] as const)(
      "createStatus refuses %s on a %s status",
      async (role, type, needs) => {
        dbState.selectQueue.push([ownList()]);

        const res = await createStatus(web, "list-A", { ...input, type, role });

        expect(res).toEqual({ error: ROLE_TYPE_ERRORS[needs] });
        expect(dbState.writes).toEqual([]);
      }
    );

    it("createStatus treats role null like no role", async () => {
      dbState.selectQueue.push([ownList()], lockedList(), [], boardOf());

      const res = await createStatus(web, "list-A", { ...input, role: null });

      expect(res).toMatchObject({ ok: true, status: { role: null } });
    });

    it("createStatus refuses a role outside the enum before the transaction", async () => {
      dbState.selectQueue.push([ownList()]);

      const res = await createStatus(web, "list-A", {
        ...input,
        role: "bogus",
      } as never);

      expect(res).toEqual({ error: INVALID_STATUS_VALUE_ERROR });
      expect(db.transaction).not.toHaveBeenCalled();
      expect(dbState.writes).toEqual([]);
    });
  });

  describe("updateStatus", () => {
    it("a type change clears a role that no longer fits", async () => {
      dbState.selectQueue.push(
        [ownStatus("ACTIVE")],
        lockedList(),
        currentStatus("ACTIVE", "in_review"),
        board(),
        [viewRow({ type: "CLOSED", role: null })]
      );

      const res = await updateStatus(web, "st-A", { type: "CLOSED" });

      expect(setOf()).toMatchObject({ type: "CLOSED", role: null });
      expect(res).toMatchObject({
        ok: true,
        roleCleared: true,
        status: { type: "CLOSED", role: null },
      });
    });

    it("a type change keeps a role that still fits", async () => {
      // The caller resends the type the status already has, with a rename.
      dbState.selectQueue.push(
        [ownStatus("ACTIVE")],
        lockedList(),
        currentStatus("ACTIVE", "in_review"),
        [],
        [viewRow({ type: "ACTIVE", name: "QA", role: "in_review" })]
      );

      const res = await updateStatus(web, "st-A", {
        name: "QA",
        type: "ACTIVE",
      });

      expect(setOf()).not.toHaveProperty("role");
      expect(res).toMatchObject({
        ok: true,
        roleCleared: false,
        status: { role: "in_review" },
      });
    });

    it("an explicit role that fits the new type is written with it", async () => {
      dbState.selectQueue.push(
        [ownStatus("ACTIVE")],
        lockedList(),
        currentStatus("ACTIVE", "in_review"),
        board(),
        [viewRow({ type: "CLOSED", role: "cancelled" })]
      );

      const res = await updateStatus(web, "st-A", {
        type: "CLOSED",
        role: "cancelled",
      });

      expect(setOf()).toMatchObject({ type: "CLOSED", role: "cancelled" });
      expect(res).toMatchObject({ ok: true, roleCleared: false });
    });

    it("an explicit role that doesn't fit the new type is refused", async () => {
      dbState.selectQueue.push(
        [ownStatus("OPEN")],
        lockedList(),
        currentStatus("OPEN", "todo")
      );

      const res = await updateStatus(web, "st-A", {
        type: "CLOSED",
        role: "todo",
      });

      // todo needs an OPEN status, whatever the status is changing to.
      expect(res).toEqual({ error: ROLE_TYPE_ERRORS.OPEN });
      expect(dbState.writes).toEqual([]);
      expect(refreshWorkspace).not.toHaveBeenCalled();
    });

    it("an explicit role that doesn't fit the current type is refused when the type stays", async () => {
      dbState.selectQueue.push(
        [ownStatus("OPEN")],
        lockedList(),
        currentStatus("OPEN", "todo")
      );

      const res = await updateStatus(web, "st-A", { role: "done" });

      expect(res).toEqual({ error: ROLE_TYPE_ERRORS.CLOSED });
      expect(dbState.writes).toEqual([]);
    });

    it("an explicit role fitting the current type is written", async () => {
      dbState.selectQueue.push(
        [ownStatus("ACTIVE")],
        lockedList(),
        currentStatus("ACTIVE"),
        [viewRow({ type: "ACTIVE", role: "blocked" })]
      );

      const res = await updateStatus(web, "st-A", { role: "blocked" });

      expect(setOf()).toMatchObject({ role: "blocked" });
      expect(res).toMatchObject({ ok: true, roleCleared: false });
    });

    it("role null clears it", async () => {
      dbState.selectQueue.push(
        [ownStatus("ACTIVE")],
        lockedList(),
        currentStatus("ACTIVE", "in_review"),
        [viewRow({ type: "ACTIVE", role: null })]
      );

      const res = await updateStatus(web, "st-A", { role: null });

      expect(setOf()).toMatchObject({ role: null });
      // The caller asked for the clear, so it is not reported as a side effect.
      expect(res).toMatchObject({
        ok: true,
        roleCleared: false,
        status: { role: null },
      });
    });

    it("a fixture without a role key counts as no role", async () => {
      // Rows read before roles existed carry no `role`: nothing to clear.
      dbState.selectQueue.push(
        [ownStatus("OPEN")],
        lockedList(),
        currentStatus("OPEN"),
        board(),
        [viewRow({ type: "ACTIVE" })]
      );

      const res = await updateStatus(web, "st-A", { type: "ACTIVE" });

      expect(setOf()).not.toHaveProperty("role");
      expect(res).toMatchObject({ ok: true, roleCleared: false });
    });

    it("refuses a role outside the enum before the transaction", async () => {
      dbState.selectQueue.push([ownStatus("OPEN")]);

      const res = await updateStatus(web, "st-A", { role: "bogus" } as never);

      expect(res).toEqual({ error: INVALID_STATUS_VALUE_ERROR });
      expect(db.transaction).not.toHaveBeenCalled();
      expect(dbState.writes).toEqual([]);
    });

    it("a role change keeps the board order untouched", async () => {
      dbState.selectQueue.push(
        [ownStatus("ACTIVE")],
        lockedList(),
        currentStatus("ACTIVE", "in_review"),
        [viewRow({ type: "ACTIVE", role: "blocked" })]
      );

      await updateStatus(web, "st-A", { role: "blocked" });

      // Only the status row is written: no ordering query, no renumber.
      expect(dbState.selectLog).toHaveLength(4);
      expect(dbState.writes).toHaveLength(1);
    });
  });

  describe("listStatuses", () => {
    it("listStatuses returns role", async () => {
      const rows = [
        viewRow({ role: "todo" }),
        viewRow({ id: "st-B", name: "Cut", type: "CLOSED", role: null }),
      ];
      dbState.selectQueue.push([ownList()], rows);

      const res = await listStatuses(web, "list-A");

      expect(res).toMatchObject({ ok: true });
      if ("ok" in res) {
        expect(res.statuses.map((s) => s.role)).toEqual(["todo", null]);
      }
    });
  });
});

describe("statusSeedsFromProject", () => {
  const backlog = {
    name: "Backlog",
    color: "#111111",
    type: "OPEN",
    dashboardCategory: "OPEN",
    orderIndex: 5,
  };
  const shipped = {
    name: "Shipped",
    color: "#222222",
    type: "CLOSED",
    dashboardCategory: "COMPLETED",
    orderIndex: 9,
  };

  beforeEach(() => {
    authz.memberships = { "ws-1": "OWNER" };
    authz.spaces = { "space-A": "ws-1", "space-S": "ws-1" };
  });

  it("copies the first active list's statuses in order, renumbered", async () => {
    dbState.selectQueue.push([{ id: "list-S1" }], [backlog, shipped]);

    const res = await statusSeedsFromProject(web, "ws-1", "space-S");

    expect(res).toEqual({
      ok: true,
      seeds: [
        { ...backlog, orderIndex: 1000 },
        { ...shipped, orderIndex: 2000 },
      ],
    });
    expect(db.select).toHaveBeenCalledTimes(2);
  });

  it("statusSeedsFromProject copies roles", async () => {
    dbState.selectQueue.push(
      [{ id: "list-S1" }],
      [
        { ...backlog, role: "backlog" },
        { ...shipped, role: null },
      ]
    );

    const res = await statusSeedsFromProject(web, "ws-1", "space-S");

    expect(res).toMatchObject({ ok: true });
    if ("ok" in res) {
      expect(res.seeds.map((s) => s.role)).toEqual(["backlog", null]);
    }
  });

  it("refuses a project in another workspace", async () => {
    authz.spaces = { "space-A": "ws-1", "space-S": "ws-2" };

    const res = await statusSeedsFromProject(web, "ws-1", "space-S");

    expect(res).toEqual({ error: COPY_SOURCE_NOT_FOUND });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("refuses a source project the agent holds no grant on", async () => {
    const res = await statusSeedsFromProject(
      agentWith({ "space-A": "full_access" }),
      "ws-1",
      "space-S"
    );

    expect(res).toEqual({ error: COPY_SOURCE_NOT_FOUND });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("refuses an archived project", async () => {
    authz.archived = ["space-S"];

    const res = await statusSeedsFromProject(web, "ws-1", "space-S");

    expect(res).toEqual({ error: COPY_SOURCE_NOT_FOUND });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("refuses a project with no active list", async () => {
    dbState.selectQueue.push([]);

    const res = await statusSeedsFromProject(web, "ws-1", "space-S");

    expect(res).toEqual({ error: COPY_SOURCE_NO_LIST });
  });

  it("refuses when the first list has no CLOSED status", async () => {
    dbState.selectQueue.push([{ id: "list-S1" }], [backlog]);

    const res = await statusSeedsFromProject(web, "ws-1", "space-S");

    expect(res).toEqual({ error: COPY_SOURCE_NO_CLOSED });
  });
});
