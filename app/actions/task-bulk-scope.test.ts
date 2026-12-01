import { beforeEach, describe, expect, it, vi } from "vitest";
import { task, workspaceMember } from "@/db/schema";
import { effectiveTaskSpaceId } from "@/lib/services/task-context";
import {
  authz,
  dbState,
  listRow,
  statusRow,
  taskCtx,
} from "@/test/authz-mock";

// Cross-tenant checks for the task reads, reorders and bulk actions. The caller
// is OWNER of ws-1 (own space space-A); the victim lives in ws-2 / space-V. An
// id the caller sends must never reach a row in another workspace.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
  createBulkNotifications: vi.fn(),
  eq: vi.fn(),
  and: vi.fn(),
}));

// The mocked db never evaluates WHERE, so guards that live only in SQL are
// proved by recording the conditions the actions build. The real builders
// still run.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.and.mockImplementation(actual.and);
  return { ...actual, eq: h.eq, and: h.and };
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
vi.mock("@/lib/workspace-limits", () => ({ requireTaskCapacity: vi.fn() }));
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

import { bulkAssignTasks } from "@/app/actions/task-assignee";
import {
  bulkArchiveTasks,
  bulkDeleteTasks,
  bulkMoveTasks,
  bulkUpdateStatus,
  createTask,
  getArchivedTasksForList,
  getTaskLocation,
  getWorkspaceMembers,
  reorderTasksById,
  reorderTasksInStatus,
} from "@/app/actions/task";

beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.clearAllMocks();
  h.eq.mockClear();
  h.and.mockClear();
  h.getSession.mockResolvedValue({
    user: { id: "user-1", name: "Mallory", email: "m@example.com" },
  });
  // Mallory owns ws-1; space-V belongs to ws-2, where she has nothing.
  authz.memberships = { "ws-1": "OWNER" };
  authz.spaces = { "space-A": "ws-1", "space-V": "ws-2" };
});

// True when some `and(...)` was given the condition `eq(column, value)`.
function whereHasEq(column: unknown, value: unknown) {
  return h.eq.mock.calls.some((args: unknown[], i: number) => {
    if (args[0] !== column || args[1] !== value) {
      return false;
    }
    const cond = h.eq.mock.results[i].value;
    return h.and.mock.calls.some((a: unknown[]) => a.includes(cond));
  });
}

const noSideEffects = () => {
  expect(dbState.writes).toEqual([]);
  expect(h.createNotifications).not.toHaveBeenCalled();
  expect(h.createBulkNotifications).not.toHaveBeenCalled();
  expect(h.writeActivityLog).not.toHaveBeenCalled();
};

describe("getWorkspaceMembers", () => {
  it("non-member of ws-2 gets Unauthorized and no rows", async () => {
    const res = await getWorkspaceMembers("ws-2");

    expect(res).toEqual({ error: "Unauthorized" });
    expect(dbState.selectQueue).toEqual([]);
    const { db } = await import("@/lib/db");
    expect(db.select).not.toHaveBeenCalled();
  });

  it("a member still lists their own workspace", async () => {
    const members = [
      { userId: "u1", name: "A", email: "a@x.io", image: null, role: "OWNER" },
    ];
    dbState.selectQueue = [members];

    expect(await getWorkspaceMembers("ws-1")).toEqual({ members });
  });
});

describe("getTaskLocation", () => {
  it("a member of ws-1 cannot locate a ws-2 task", async () => {
    authz.resolveTaskContext.mockResolvedValue(taskCtx());
    // A query that still ran would find the row; the answer must not use it.
    const row = {
      listId: "list-V",
      taskSpaceId: "space-V",
      listSpaceId: "space-V",
    };
    dbState.selectQueue = [[row], [row]];

    expect(await getTaskLocation("ws-1", "task-V")).toEqual({
      error: "Task not found",
    });
    // Naming the real workspace without any permission there is refused too.
    expect(await getTaskLocation("ws-2", "task-V")).toEqual({
      error: "Task not found",
    });
  });

  it("a user with access gets the task's own space and list", async () => {
    authz.memberships = { "ws-2": "MEMBER" };
    authz.perms = { "ws-2/space-V": "view" };
    authz.resolveTaskContext.mockResolvedValue(taskCtx());

    expect(await getTaskLocation("ws-2", "task-V")).toEqual({
      spaceId: "space-V",
      listId: "list-V",
    });
  });

  it("an unknown task is not found", async () => {
    authz.resolveTaskContext.mockResolvedValue(null);

    expect(await getTaskLocation("ws-1", "nope")).toEqual({
      error: "Task not found",
    });
  });
});

describe("bulk actions refuse another workspace's space", () => {
  const cases: [string, () => Promise<unknown>][] = [
    [
      "bulkUpdateStatus",
      () => bulkUpdateStatus("ws-1", "space-V", "list-V", ["task-V"], "st-V"),
    ],
    [
      "bulkArchiveTasks",
      () => bulkArchiveTasks("ws-1", "space-V", "list-V", ["task-V"]),
    ],
    [
      "bulkMoveTasks",
      () => bulkMoveTasks("ws-1", "space-V", ["task-V"], "list-V"),
    ],
    [
      "bulkDeleteTasks",
      () => bulkDeleteTasks("ws-1", "space-V", "list-V", ["task-V"]),
    ],
    [
      "bulkAssignTasks",
      () =>
        bulkAssignTasks("ws-1", "space-V", "list-V", ["task-V"], ["u1"], "add"),
    ],
  ];

  it.each(cases)("%s: error, no write, no notifications", async (_n, run) => {
    const res = await run();

    expect(res).toHaveProperty("error");
    noSideEffects();
  });
});

describe("createTask", () => {
  it("OWNER of ws-1 cannot create in ws-2's space", async () => {
    const res = await createTask("ws-1", "space-V", "list-V", { title: "x" });

    expect(res).toEqual({ error: "Forbidden" });
    noSideEffects();
  });
});

describe("reorderTasksById", () => {
  it("foreign ids are not updated", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    // taskIdsInSpace keeps only the ids that live in space-A.
    dbState.selectQueue = [[{ id: "task-A" }]];

    const res = await reorderTasksById("ws-1", "space-A", ["task-V", "task-A"]);

    expect(res).toEqual({ ok: true });
    const updates = dbState.writes.filter((w) => w.op === "update");
    expect(updates).toHaveLength(1);
    // task-A keeps the position it had in the caller's array.
    expect(updates[0].args[1]).toMatchObject({ orderIndex: 2000 });
  });
});

describe("list ids bound to their own space", () => {
  it("reorderTasksInStatus: a ws-2 list is refused", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue = [[listRow()]];

    const res = await reorderTasksInStatus("ws-1", "space-A", "list-V", [
      "task-V",
    ]);

    expect(res).toEqual({ error: "Forbidden" });
    expect(dbState.writes).toEqual([]);
  });

  it("getArchivedTasksForList: a ws-2 list is refused", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue = [[listRow()], [{ id: "t", title: "secret" }]];

    const res = await getArchivedTasksForList("ws-1", "space-A", "list-V");

    expect(res).toEqual({ error: "Forbidden" });
  });

  it("reorderTasksInStatus: an own list still reorders", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue = [
      [listRow({ listId: "list-A", spaceId: "space-A", workspaceId: "ws-1" })],
    ];

    const res = await reorderTasksInStatus("ws-1", "space-A", "list-A", [
      "task-A",
    ]);

    expect(res).toEqual({ ok: true });
    expect(dbState.writes.filter((w) => w.op === "update")).toHaveLength(1);
    // The update is still limited to the authorized list, so an id of a task
    // in any other list is left alone.
    expect(whereHasEq(task.listId, "list-A")).toBe(true);
    expect(whereHasEq(task.listId, "list-V")).toBe(false);
  });
});

describe("bulkUpdateStatus", () => {
  it("own space still updates", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue = [
      [
        statusRow({
          id: "st-A",
          listId: "list-A",
          name: "Done",
          type: "CLOSED",
        }),
      ],
      [
        {
          id: "task-A",
          title: "Mine",
          oldStatusId: "st-old",
          oldStatusName: "Todo",
        },
      ],
    ];

    const res = await bulkUpdateStatus(
      "ws-1",
      "space-A",
      "list-A",
      ["task-A"],
      "st-A"
    );

    expect(res).toEqual({ ok: true });
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      expect.anything(),
      expect.anything()
    );
  });
});

// A caller authorized for space-A can still send task ids from any other
// space. The only guard is the SQL condition on the task's effective space, so
// each action must build `eq(effectiveTaskSpaceId, "space-A")` for its task
// lookup (the mocked db cannot evaluate it, so the recorded condition is the
// proof).
describe("bulk actions limit task ids to the authorized space", () => {
  beforeEach(() => {
    authz.perms = { "ws-1/space-A": "full_access" };
  });

  it("bulkUpdateStatus", async () => {
    dbState.selectQueue = [
      [statusRow({ id: "st-A", listId: "list-A", name: "Done", type: "OPEN" })],
      [],
    ];

    const res = await bulkUpdateStatus(
      "ws-1",
      "space-A",
      "list-A",
      ["task-V"],
      "st-A"
    );

    expect(res).toEqual({ ok: true });
    expect(whereHasEq(effectiveTaskSpaceId, "space-A")).toBe(true);
    expect(dbState.writes).toEqual([]);
  });

  it("bulkArchiveTasks", async () => {
    dbState.selectQueue = [[]];

    const res = await bulkArchiveTasks("ws-1", "space-A", "list-A", ["task-V"]);

    expect(res).toEqual({ ok: true });
    expect(whereHasEq(effectiveTaskSpaceId, "space-A")).toBe(true);
    expect(dbState.writes).toEqual([]);
  });

  it("bulkDeleteTasks", async () => {
    dbState.selectQueue = [[]];

    const res = await bulkDeleteTasks("ws-1", "space-A", "list-A", ["task-V"]);

    expect(res).toEqual({ ok: true });
    expect(whereHasEq(effectiveTaskSpaceId, "space-A")).toBe(true);
    expect(dbState.writes).toEqual([]);
  });

  it("bulkMoveTasks", async () => {
    dbState.selectQueue = [
      // resolveMoveTarget: the target list, in the caller's own space
      [
        {
          spaceId: "space-A",
          listArchived: false,
          spaceArchived: false,
          spaceWorkspaceId: "ws-1",
        },
      ],
      // target list statuses, then its name
      [{ id: "st-1", name: "Todo", type: "OPEN", orderIndex: 0 }],
      [{ name: "Target" }],
      // the per-task lookup finds nothing in space-A
      [],
    ];

    const res = await bulkMoveTasks("ws-1", "space-A", ["task-V"], "list-A");

    expect(res).toEqual({ ok: true, moved: 0 });
    expect(whereHasEq(effectiveTaskSpaceId, "space-A")).toBe(true);
    expect(dbState.writes).toEqual([]);
  });

  // The guard for this action lives in app/actions/task-assignee.ts.
  it("bulkAssignTasks", async () => {
    dbState.selectQueue = [[{ userId: "u1" }], []];

    const res = await bulkAssignTasks(
      "ws-1",
      "space-A",
      "list-A",
      ["task-V"],
      ["u1"],
      "add"
    );

    expect(res).toMatchObject({ ok: true });
    // The assignee check only accepts ACTIVE members of this workspace.
    expect(whereHasEq(workspaceMember.workspaceId, "ws-1")).toBe(true);
    expect(whereHasEq(workspaceMember.status, "ACTIVE")).toBe(true);
    expect(whereHasEq(effectiveTaskSpaceId, "space-A")).toBe(true);
    expect(dbState.writes).toEqual([]);
  });
});
