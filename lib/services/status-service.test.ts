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
  STATUS_USED_BY_HIDDEN_TASKS_ERROR,
  statusRowsFor,
  statusSeedsFromProject,
  updateStatus,
} from "@/lib/services/status-service";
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
  ...o,
});

// The row the list-row lock select returns while the list exists.
const lockedList = () => [{ id: "list-A" }];

// The status's row as read under the lock (its current type, not the one the
// context lookup saw before the lock).
const currentStatus = (type: "OPEN" | "ACTIVE" | "CLOSED") => [{ type }];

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
    dbState.selectQueue.push([ownList()], lockedList(), [], [{ maxIdx: 4000 }]);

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
        orderIndex: 5000,
      },
    ]);
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
    expect(res).toMatchObject({
      ok: true,
      workspaceId: "ws-1",
      listId: "list-A",
      status: { name: "QA", color: "#FF8800", orderIndex: 5000 },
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
      [viewRow({ type: "ACTIVE" })]
    );

    const res = await updateStatus(web, "st-A", { type: "ACTIVE" });

    expect(res).toMatchObject({ ok: true, status: { type: "ACTIVE" } });
    expect(dbState.writes).toHaveLength(1);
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
    expect(
      await updateStatus(web, "st-A", { color: "#000000" })
    ).toMatchObject({ ok: true });
  });
});

describe("updateStatus type change recomputes the dashboard category", () => {
  const setOf = () => {
    const [write] = dbState.writes;
    return write.args[write.args.indexOf("set") + 1] as Record<string, unknown>;
  };

  it.each([
    ["OPEN", "OPEN"],
    ["ACTIVE", "WORKING"],
    ["CLOSED", "COMPLETED"],
  ] as const)("type %s without a category sets %s", async (type, category) => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
      [{ remaining: 1 }],
      [viewRow({ type, dashboardCategory: category })]
    );

    await updateStatus(web, "st-A", { type });

    expect(setOf()).toMatchObject({ type, dashboardCategory: category });
    expect(DASHBOARD_CATEGORY_BY_TYPE[type]).toBe(category);
  });

  it("an explicit category wins over the one the type implies", async () => {
    dbState.selectQueue.push(
      [ownStatus("OPEN")],
      lockedList(),
      currentStatus("OPEN"),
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
  ])("updateStatus on a status of %s answers Status not found", async (_label, row) => {
    dbState.selectQueue.push([row()]);
    expect(await updateStatus(web, "st-A", { color: "#000000" })).toEqual({
      error: "Status not found",
    });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it.each([
    ["an archived list", archivedStatusList],
    ["an archived project", archivedStatusProject],
  ])("deleteStatus on a status of %s answers Status not found", async (_label, row) => {
    dbState.selectQueue.push([row()]);
    expect(await deleteStatus(web, "st-A")).toEqual({
      error: "Status not found",
    });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("a permission failure on an archived list still reports the permission", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue.push([archivedList()]);
    expect(await createStatus(web, "list-A", input)).toEqual({
      error: "You need Full Access to manage statuses",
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
