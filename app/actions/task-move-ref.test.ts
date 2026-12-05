import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { task } from "@/db/schema";
import { EXTERNAL_REF_TAKEN_ERROR } from "@/lib/external-ref";
import { authz, dbState, taskCtx } from "@/test/authz-mock";

// A task's external ref is unique per list among live tasks, so every action
// that changes `task.list_id` must keep that true: moveTask, bulkMoveTasks and
// bulkUpdateStatus (the Sprint view drops a task onto a status of another
// list). duplicateTask copies the type and leaves the ref behind.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
  createBulkNotifications: vi.fn(),
  requireTaskCapacity: vi.fn(),
  landingStatusId: vi.fn(),
  and: vi.fn(),
}));

// The mocked db never evaluates WHERE, so a guard that lives in SQL is proved
// by rendering the conditions the action builds. The real builder still runs.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.and.mockImplementation(actual.and);
  return { ...actual, and: h.and };
});

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/workspace-limits", () => ({
  requireTaskCapacity: h.requireTaskCapacity,
}));
vi.mock("@/lib/status-landing", () => ({
  landingStatusId: h.landingStatusId,
  doneStatusId: vi.fn(),
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/notifications/create-bulk-notifications", () => ({
  createBulkNotifications: h.createBulkNotifications,
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (importOriginal) =>
  (await import("@/test/authz-mock")).taskContextMock(importOriginal)
);

import {
  bulkMoveTasks,
  bulkUpdateStatus,
  duplicateTask,
  moveTask,
} from "@/app/actions/task";
import { db } from "@/lib/db";

const dialect = new PgDialect();

// Every where-clause built so far that mentions the ref column, as SQL.
function refQueries() {
  return h.and.mock.results
    .filter((r) => r.value)
    .map((r) => dialect.sqlToQuery(r.value))
    .filter((q) => q.sql.includes('"external_ref"'));
}

const refConflict = () =>
  Object.assign(new Error("Failed query"), {
    cause: { code: "23505", constraint_name: "task_list_external_ref_unique" },
  });

const target = (over: Record<string, unknown> = {}) => ({
  spaceId: "space-C",
  listArchived: false,
  spaceArchived: false,
  spaceWorkspaceId: "ws-1",
  ...over,
});

const ctx = (over: Record<string, unknown> = {}) =>
  taskCtx({
    taskId: "t1",
    workspaceId: "ws-1",
    spaceId: "space-B",
    listId: "list-B",
    statusId: "st-1",
    title: "Task",
    externalRef: null,
    ...over,
  });

const updates = () => dbState.writes.filter((w) => w.op === "update");
const setValues = (w: (typeof dbState.writes)[number]) =>
  w.args[w.args.indexOf("set") + 1] as Record<string, unknown>;

beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({
    user: { id: "user-1", name: "Mallory", email: "m@example.com" },
  });
  h.landingStatusId.mockResolvedValue("st-landing");
  h.requireTaskCapacity.mockResolvedValue({ seqBase: 41 });
  authz.memberships = { "ws-1": "OWNER" };
  authz.spaces = { "space-B": "ws-1", "space-C": "ws-1" };
  authz.resolveTaskContext.mockResolvedValue(ctx());
});

describe("moveTask", () => {
  it("moveTask refuses a target list where the ref is taken", async () => {
    authz.resolveTaskContext.mockResolvedValue(ctx({ externalRef: "R-1" }));
    // target, current status name, match by name, then the ref lookup
    dbState.selectQueue = [
      [target()],
      [{ name: "Open" }],
      [{ id: "st-c" }],
      [{ id: "other" }],
    ];

    expect(await moveTask("ws-1", "space-B", "t1", "list-C")).toEqual({
      error: EXTERNAL_REF_TAKEN_ERROR,
    });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();

    // The lookup is on the target list, for the ref, among live tasks, and
    // leaves the task itself out (a move to the same list is not a clash).
    const [q] = refQueries();
    expect(q.sql).toContain('"task"."list_id" = $');
    expect(q.sql).toContain('"task"."external_ref" in (');
    expect(q.sql).toContain('"deleted_at" is null');
    expect(q.sql).toContain('"task"."id" not in (');
    expect(q.params).toEqual(expect.arrayContaining(["list-C", "R-1", "t1"]));
  });

  it("moves a task whose ref is free in the target list", async () => {
    authz.resolveTaskContext.mockResolvedValue(ctx({ externalRef: "R-1" }));
    dbState.selectQueue = [
      [target()],
      [{ name: "Open" }],
      [{ id: "st-c" }],
      [],
    ];

    expect(await moveTask("ws-1", "space-B", "t1", "list-C")).toEqual({
      ok: true,
    });
    expect(setValues(updates()[0])).toMatchObject({
      listId: "list-C",
      statusId: "st-c",
    });
  });

  it("moveTask without a ref makes no extra select", async () => {
    dbState.selectQueue = [[target()], [{ name: "Open" }], [{ id: "st-c" }]];

    expect(await moveTask("ws-1", "space-B", "t1", "list-C")).toEqual({
      ok: true,
    });
    // target, status name, match, then the two recipient lookups after the move
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(5);
    expect(refQueries()).toHaveLength(0);
  });

  it("a unique violation on the update reads as the same error", async () => {
    authz.resolveTaskContext.mockResolvedValue(ctx({ externalRef: "R-1" }));
    dbState.selectQueue = [
      [target()],
      [{ name: "Open" }],
      [{ id: "st-c" }],
      [],
    ];
    vi.mocked(db.update).mockImplementationOnce((() => ({
      set: () => ({ where: () => Promise.reject(refConflict()) }),
    })) as never);

    expect(await moveTask("ws-1", "space-B", "t1", "list-C")).toEqual({
      error: EXTERNAL_REF_TAKEN_ERROR,
    });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("any other database error on the update is not swallowed", async () => {
    dbState.selectQueue = [[target()], [{ name: "Open" }], [{ id: "st-c" }]];
    vi.mocked(db.update).mockImplementationOnce((() => ({
      set: () => ({ where: () => Promise.reject(new Error("boom")) }),
    })) as never);

    await expect(moveTask("ws-1", "space-B", "t1", "list-C")).rejects.toThrow(
      "boom"
    );
  });

  it("the fallback status uses landingStatusId", async () => {
    // The task's status name has no match in the target list.
    dbState.selectQueue = [[target()], [{ name: "Gone" }], []];

    expect(await moveTask("ws-1", "space-B", "t1", "list-C")).toEqual({
      ok: true,
    });
    expect(h.landingStatusId).toHaveBeenCalledWith(db, "list-C");
    expect(setValues(updates()[0])).toMatchObject({ statusId: "st-landing" });
  });

  it("a task without a status lands the same way", async () => {
    authz.resolveTaskContext.mockResolvedValue(ctx({ statusId: null }));
    dbState.selectQueue = [[target()]];

    await moveTask("ws-1", "space-B", "t1", "list-C");
    expect(h.landingStatusId).toHaveBeenCalledWith(db, "list-C");
    expect(setValues(updates()[0])).toMatchObject({ statusId: "st-landing" });
  });

  it("a target list with no statuses is refused", async () => {
    h.landingStatusId.mockResolvedValue(null);
    dbState.selectQueue = [[target()], [{ name: "Gone" }], []];

    expect(await moveTask("ws-1", "space-B", "t1", "list-C")).toEqual({
      error: "Target list has no statuses",
    });
    expect(dbState.writes).toEqual([]);
  });
});

describe("bulkMoveTasks", () => {
  const statuses = [
    {
      id: "st-plans",
      name: "Plans",
      type: "OPEN",
      role: "backlog",
      orderIndex: 1000,
    },
    {
      id: "st-todo",
      name: "Todo",
      type: "OPEN",
      role: "todo",
      orderIndex: 2000,
    },
    {
      id: "st-done",
      name: "Done",
      type: "CLOSED",
      role: "done",
      orderIndex: 3000,
    },
  ];
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    listId: "list-B",
    statusId: "st-1",
    externalRef: null,
    ...over,
  });
  // target, its statuses, its name, then one lookup per task
  const arrange = (...rest: unknown[][]) => {
    dbState.selectQueue = [[target()], statuses, [{ name: "Target" }], ...rest];
  };

  it("bulkMoveTasks refuses the whole batch on one clash", async () => {
    arrange(
      [row("t1")],
      [row("t2", { externalRef: "R-1" })],
      [{ id: "other", ref: "R-1" }]
    );

    expect(
      await bulkMoveTasks("ws-1", "space-B", ["t1", "t2"], "list-C")
    ).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    // Nothing moved, not even the task without a ref, and nothing was sent.
    expect(dbState.writes).toEqual([]);
    expect(db.transaction).not.toHaveBeenCalled();
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.createBulkNotifications).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();

    // One lookup for the whole set: the target list, the refs, live tasks,
    // and not the tasks being moved.
    expect(refQueries()).toHaveLength(1);
    const [q] = refQueries();
    expect(q.sql).toContain('"task"."external_ref" in (');
    expect(q.sql).toContain('"task"."id" not in (');
    expect(q.params).toEqual(
      expect.arrayContaining(["list-C", "R-1", "t1", "t2"])
    );
  });

  it("two moved tasks with one ref are refused before any lookup or write", async () => {
    arrange(
      [row("t1", { externalRef: "R-1" })],
      [row("t2", { externalRef: "R-1", listId: "list-D" })]
    );

    expect(
      await bulkMoveTasks("ws-1", "space-B", ["t1", "t2"], "list-C")
    ).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expect(dbState.writes).toEqual([]);
    expect(refQueries()).toHaveLength(0);
    expect(dbState.selectQueue).toEqual([]);
  });

  it("refs that differ in case are different refs", async () => {
    arrange(
      [row("t1", { externalRef: "R-1" })],
      [row("t2", { externalRef: "r-1" })],
      [],
      [{ name: "Open" }],
      [{ name: "Open" }]
    );

    expect(
      await bulkMoveTasks("ws-1", "space-B", ["t1", "t2"], "list-C")
    ).toEqual({ ok: true, moved: 2 });
  });

  it("a task already in the target list is not moved but still holds its ref", async () => {
    arrange(
      [row("t1", { externalRef: "R-1" })],
      [row("t2", { listId: "list-C", externalRef: "R-1" })],
      [{ id: "t2", ref: "R-1" }]
    );

    // t2 stays where it is, so t1's ref clashes with it.
    expect(
      await bulkMoveTasks("ws-1", "space-B", ["t1", "t2"], "list-C")
    ).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expect(dbState.writes).toEqual([]);
  });

  it("moves every task in one transaction and keeps the old selects for tasks without refs", async () => {
    arrange([row("t1")], [row("t2")], [{ name: "Open" }], [{ name: "Open" }]);

    expect(
      await bulkMoveTasks("ws-1", "space-B", ["t1", "t2"], "list-C")
    ).toEqual({ ok: true, moved: 2 });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(updates()).toHaveLength(2);
    expect(updates().map((w) => setValues(w).listId)).toEqual([
      "list-C",
      "list-C",
    ]);
    expect(refQueries()).toHaveLength(0);
  });

  it("a single task without a ref makes the same eight selects as before", async () => {
    arrange([row("t1")], [{ name: "Open" }]);

    await bulkMoveTasks("ws-1", "space-B", ["t1"], "list-C");
    // target, statuses, list name, task, status name, sprints, assignees,
    // watchers
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(8);
  });

  it("a unique violation inside the batch refuses it and logs nothing", async () => {
    arrange(
      [row("t1", { externalRef: "R-1" })],
      [row("t2", { externalRef: "R-2" })],
      [],
      [{ name: "Open" }],
      [{ name: "Open" }]
    );
    const ok = { set: () => ({ where: () => Promise.resolve(undefined) }) };
    const clash = {
      set: () => ({ where: () => Promise.reject(refConflict()) }),
    };
    vi.mocked(db.update)
      .mockImplementationOnce((() => ok) as never)
      .mockImplementationOnce((() => clash) as never);

    expect(
      await bulkMoveTasks("ws-1", "space-B", ["t1", "t2"], "list-C")
    ).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.createBulkNotifications).not.toHaveBeenCalled();
  });

  it("the fallback status comes from the rows it already fetched, by role", async () => {
    // "Gone" matches nothing in the target list: Todo, not Plans, is the landing.
    arrange([row("t1")], [{ name: "Gone" }]);

    await bulkMoveTasks("ws-1", "space-B", ["t1"], "list-C");
    expect(setValues(updates()[0])).toMatchObject({ statusId: "st-todo" });
    expect(h.landingStatusId).not.toHaveBeenCalled();
  });

  it("a status that matches by name still wins over the landing status", async () => {
    arrange([row("t1")], [{ name: "Done" }]);

    await bulkMoveTasks("ws-1", "space-B", ["t1"], "list-C");
    expect(setValues(updates()[0])).toMatchObject({ statusId: "st-done" });
  });
});

describe("bulkUpdateStatus", () => {
  const status = {
    id: "st-c",
    name: "Done",
    type: "CLOSED",
    listId: "list-C",
  };
  const affected = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    title: id,
    oldStatusId: "st-1",
    oldStatusName: "Open",
    listId: "list-B",
    externalRef: null,
    ...over,
  });
  const run = () =>
    bulkUpdateStatus("ws-1", "space-B", "list-B", ["t1", "t2"], "st-c");

  it("refuses a status of another list when a moved task's ref is taken there", async () => {
    dbState.selectQueue = [
      [status],
      [affected("t1", { externalRef: "R-1" }), affected("t2")],
      [{ id: "other", ref: "R-1" }],
    ];

    expect(await run()).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    const [q] = refQueries();
    expect(q.sql).toContain('"task"."list_id" = $');
    expect(q.sql).toContain('"task"."id" not in (');
    expect(q.params).toEqual(
      expect.arrayContaining(["list-C", "R-1", "t1", "t2"])
    );
  });

  it("moves them when the refs are free in that list", async () => {
    dbState.selectQueue = [
      [status],
      [affected("t1", { externalRef: "R-1" }), affected("t2")],
      [],
    ];

    expect(await run()).toEqual({ ok: true });
    expect(setValues(updates()[0])).toMatchObject({
      statusId: "st-c",
      listId: "list-C",
    });
  });

  it("refuses two moved tasks that carry the same ref", async () => {
    dbState.selectQueue = [
      [status],
      [
        affected("t1", { externalRef: "R-1" }),
        affected("t2", { externalRef: "R-1", listId: "list-D" }),
      ],
    ];

    expect(await run()).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expect(dbState.writes).toEqual([]);
    expect(refQueries()).toHaveLength(0);
  });

  it("tasks already in the status's list do not change list, so no lookup", async () => {
    dbState.selectQueue = [
      [status],
      [
        affected("t1", { externalRef: "R-1", listId: "list-C" }),
        affected("t2", { externalRef: "R-2", listId: "list-C" }),
      ],
      [],
    ];

    expect(await run()).toEqual({ ok: true });
    expect(refQueries()).toHaveLength(0);
  });

  it("tasks without refs make no extra select", async () => {
    dbState.selectQueue = [[status], [affected("t1"), affected("t2")], []];

    await run();
    // status, affected tasks, watchers of the changed tasks
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(3);
    expect(refQueries()).toHaveLength(0);
  });

  it("a unique violation on the update reads as the same error", async () => {
    dbState.selectQueue = [
      [status],
      [affected("t1", { externalRef: "R-1" })],
      [],
    ];
    vi.mocked(db.update).mockImplementationOnce((() => ({
      set: () => ({ where: () => Promise.reject(refConflict()) }),
    })) as never);

    expect(await run()).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });
});

describe("duplicateTask", () => {
  const original = {
    id: "t1",
    workspaceId: "ws-1",
    spaceId: "space-B",
    listId: "list-B",
    parentTaskId: null,
    statusId: "st-1",
    title: "Orig",
    description: null,
    priority: "NONE",
    type: "bug",
    externalRef: "R-1",
    reporterId: "user-1",
    reporterAgentId: null,
    dueDateStart: null,
    dueDateEnd: null,
    orderIndex: 1000,
    seqNumber: 7,
    listSpaceId: "space-B",
  };

  it("copies the type of the task and its subtasks, and leaves the ref behind", async () => {
    const sub = {
      ...original,
      id: "t2",
      parentTaskId: "t1",
      title: "Sub",
      type: "chore",
      externalRef: "R-2",
    };
    // original, subtasks, next sibling
    dbState.selectQueue = [[original], [sub], []];

    const res = await duplicateTask("ws-1", "space-B", "list-B", "t1");

    expect(res).toHaveProperty("taskId");
    const insert = dbState.writes.find(
      (w) => w.op === "insert" && w.table === task
    );
    const rows = insert?.args[insert.args.indexOf("values") + 1] as {
      title: string;
      type: string;
      externalRef: string | null;
    }[];
    expect(
      Object.fromEntries(rows.map((r) => [r.title, [r.type, r.externalRef]]))
    ).toEqual({ "Orig (Copy)": ["bug", null], Sub: ["chore", null] });
  });
});
