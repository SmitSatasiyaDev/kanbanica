import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { taskSprint } from "@/db/schema";
import { effectiveTaskSpaceId } from "@/lib/services/task-context";
import {
  authz,
  dbState,
  listRow,
  sprintRow,
  taskCtx,
} from "@/test/authz-mock";
import {
  addTaskToSprint,
  bulkMoveTasksToSprint,
  bulkRemoveTasksFromSprint,
  closeSprint,
  createSprint,
  deleteSprint,
  getDefaultListForSprint,
  markAllSprintTasksDone,
  removeTaskFromSprint,
  saveSprintSettings,
  startSprint,
  updateStoryPoints,
} from "./sprint";

// Sprint actions must derive where a sprint, task or list lives from its own
// row and ignore the ids the client sends. The caller is OWNER of ws-1 with
// full access to space-A. The "victim" rows (the authz-mock defaults) live in
// ws-2 / space-V, where the caller has no role.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  closeSprintAndRollover: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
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
vi.mock("@/lib/sprint/rollover", () => ({
  closeSprintAndRollover: h.closeSprintAndRollover,
}));
vi.mock("@/lib/user-timezone", () => ({
  getUserToday: vi.fn(async () => "2026-01-05"),
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (importOriginal) =>
  (await import("@/test/authz-mock")).taskContextMock(importOriginal)
);

const settings = {
  sprintAutoArchiveAfterN: null,
  sprintAutoCreateNext: false,
  sprintAutoMarkDone: false,
  sprintAutoMoveIncomplete: false,
  sprintDateFormat: "MMM d",
  sprintDefaultDurationWeeks: 2,
  sprintNameFormat: "Sprint {n}",
  sprintStartDay: 1,
};

// A sprint in the caller's own workspace and space.
const ownSprint = (o: Record<string, unknown> = {}) =>
  sprintRow({
    sprintId: "sprint-A",
    spaceId: "space-A",
    workspaceId: "ws-1",
    ...o,
  });

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.getSession.mockReset();
  h.closeSprintAndRollover.mockReset();
  h.writeActivityLog.mockReset();
  h.refreshWorkspace.mockReset();
  h.eq.mockClear();
  h.and.mockClear();
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "OWNER" };
  authz.perms = { "ws-1/space-A": "full_access" };
  authz.spaces = { "space-A": "ws-1" };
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

describe("space-level actions refuse a space outside the workspace", () => {
  const calls: [string, () => Promise<unknown>][] = [
    [
      "createSprint",
      () =>
        createSprint("ws-1", "space-V", {
          name: "S1",
          startDate: "2026-01-05",
          durationWeeks: 2,
        }),
    ],
    ["startSprint", () => startSprint("ws-1", "space-V", "sprint-V")],
    ["deleteSprint", () => deleteSprint("ws-1", "space-V", "sprint-V")],
    [
      "closeSprint",
      () => closeSprint("ws-1", "space-V", "sprint-V", "leave_as_is"),
    ],
    [
      "saveSprintSettings",
      () => saveSprintSettings("ws-1", "space-V", settings),
    ],
  ];

  it.each(calls)("%s", async (_name, call) => {
    const result = await call();

    expect(result).toHaveProperty("error");
    expect(dbState.writes).toEqual([]);
    expect(h.closeSprintAndRollover).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("sprint-id actions refuse a sprint of another workspace", () => {
  const calls: [string, () => Promise<unknown>][] = [
    [
      "removeTaskFromSprint",
      () => removeTaskFromSprint("ws-1", "space-A", "sprint-V", "task-A"),
    ],
    [
      "updateStoryPoints",
      () => updateStoryPoints("ws-1", "space-A", "sprint-V", "task-A", 5),
    ],
    [
      "bulkRemoveTasksFromSprint",
      () => bulkRemoveTasksFromSprint("ws-1", "space-A", "sprint-V", ["task-A"]),
    ],
    [
      "markAllSprintTasksDone",
      () => markAllSprintTasksDone("ws-1", "space-A", "list-A", "sprint-V"),
    ],
  ];

  it.each(calls)("%s", async (_name, call) => {
    dbState.selectQueue = [[sprintRow()]];

    const result = await call();

    expect(result).toEqual({ error: "Sprint not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("addTaskToSprint", () => {
  it("own task cannot join a ws-2 sprint", async () => {
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ taskId: "task-A", workspaceId: "ws-1", spaceId: "space-A" })
    );
    authz.perms["ws-1/space-A"] = "edit";
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue = [[{ id: "task-A" }], [sprintRow()]];

    const result = await addTaskToSprint(
      "ws-1",
      "space-A",
      "sprint-V",
      "task-A"
    );

    expect(result).toEqual({ error: "Sprint not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("guest cannot add task-B from private space-B", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    authz.perms["ws-1/space-A"] = "edit";
    authz.spaces["space-B"] = "ws-1";
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ taskId: "task-B", workspaceId: "ws-1", spaceId: "space-B" })
    );
    dbState.selectQueue = [[{ id: "task-B" }], [], []];

    const result = await addTaskToSprint(
      "ws-1",
      "space-A",
      "sprint-A",
      "task-B"
    );

    expect(result).toEqual({ error: "Task not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("adds an own task to a sprint in the task's space and refreshes that space", async () => {
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ taskId: "task-A", workspaceId: "ws-1", spaceId: "space-A" })
    );
    dbState.selectQueue = [[{ id: "task-A" }], [ownSprint()], []];

    const result = await addTaskToSprint(
      "ws-1",
      "space-A",
      "sprint-A",
      "task-A",
      3
    );

    expect(result).toEqual({ ok: true });
    expect(dbState.writes).toHaveLength(1);
    expect(dbState.writes[0].table).toBe(taskSprint);
    expect(dbState.writes[0].args[1]).toMatchObject({
      taskId: "task-A",
      sprintId: "sprint-A",
      points: 3,
    });
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      expect.arrayContaining(["/ws-1/space-A"])
    );
  });
});

describe("bulkMoveTasksToSprint", () => {
  it("foreign task ids are skipped", async () => {
    dbState.selectQueue = [
      [{ id: "sprint-A", status: "PLANNED" }],
      // taskIdsInSpace: only task-A lives in space-A.
      [{ id: "task-A" }],
      // existing sprint membership for task-A.
      [],
    ];

    const result = await bulkMoveTasksToSprint(
      "ws-1",
      "space-A",
      null,
      ["task-A", "task-V"],
      "sprint-A"
    );

    expect(result).toEqual({ ok: true, moved: 1 });
    const inserts = dbState.writes.filter((w) => w.op === "insert");
    expect(inserts).toHaveLength(1);
    expect(inserts[0].args[1]).toMatchObject({ taskId: "task-A" });
  });
});

describe("markAllSprintTasksDone", () => {
  it("a list in the sprint's own space works", async () => {
    dbState.selectQueue = [
      [ownSprint()],
      [listRow({ listId: "list-A", spaceId: "space-A", workspaceId: "ws-1" })],
      [{ id: "closed-1", name: "Done" }],
      [{ taskId: "task-1", statusType: "ACTIVE" }],
    ];

    const result = await markAllSprintTasksDone(
      "ws-1",
      "space-A",
      "list-A",
      "sprint-A"
    );

    expect(result).toEqual({ affected: 1 });
    expect(dbState.writes).toHaveLength(1);
    expect(dbState.writes[0].op).toBe("update");
    // The sprint's task lookup is limited to the sprint's own space, so a task
    // of another space that sits in the sprint is never marked done.
    expect(whereHasEq(effectiveTaskSpaceId, "space-A")).toBe(true);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-1",
      "u1",
      "status_changed",
      expect.objectContaining({ to: "closed-1" })
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      expect.arrayContaining(["/ws-1/space-A/list/list-A"])
    );
  });

  it("picks the done-role status before any other CLOSED one, and logs its name", async () => {
    dbState.selectQueue = [
      [ownSprint()],
      [listRow({ listId: "list-A", spaceId: "space-A", workspaceId: "ws-1" })],
      [{ id: "done-1", name: "Done" }],
      [{ taskId: "task-1", statusType: "ACTIVE" }],
    ];

    await markAllSprintTasksDone("ws-1", "space-A", "list-A", "sprint-A");

    // The status lookup is the third select. The mocked db returns the row it
    // is given, so the ORDER BY is what proves "Done" wins over a Cancelled
    // status that sits earlier on the board.
    const lookup = dbState.selectLog[2];
    const order = (lookup.orderBy ?? []).map(
      (o) => new PgDialect().sqlToQuery(o as SQL).sql
    );
    expect(order[0]).toBe(
      `case when "list_status"."role" = 'done' then 0 else 1 end`
    );
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-1",
      "u1",
      "status_changed",
      expect.objectContaining({ to: "done-1", to_status_name: "Done" })
    );
  });

  it("a list with no CLOSED status is refused", async () => {
    dbState.selectQueue = [
      [ownSprint()],
      [listRow({ listId: "list-A", spaceId: "space-A", workspaceId: "ws-1" })],
      [],
    ];

    expect(
      await markAllSprintTasksDone("ws-1", "space-A", "list-A", "sprint-A")
    ).toEqual({ error: "No closed status found in this list" });
    expect(dbState.writes).toEqual([]);
  });

  it("a list of another workspace is refused", async () => {
    dbState.selectQueue = [[ownSprint()], [listRow()]];

    const result = await markAllSprintTasksDone(
      "ws-1",
      "space-A",
      "list-V",
      "sprint-A"
    );

    expect(result).toEqual({ error: "List not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a list of another space in the same workspace is refused", async () => {
    dbState.selectQueue = [
      [ownSprint()],
      [listRow({ spaceId: "space-B", workspaceId: "ws-1" })],
    ];

    const result = await markAllSprintTasksDone(
      "ws-1",
      "space-A",
      "list-V",
      "sprint-A"
    );

    expect(result).toEqual({ error: "List not found" });
    expect(dbState.writes).toEqual([]);
  });
});

describe("getDefaultListForSprint", () => {
  it("a ws-2 sprint id leaks no list", async () => {
    dbState.selectQueue = [[sprintRow()], [{ listId: "list-V" }]];

    const result = await getDefaultListForSprint(
      "ws-1",
      "space-A",
      "sprint-V"
    );

    expect(result).toEqual({ error: "Sprint not found" });
  });

  it("a sprint of the caller's own space gives its list", async () => {
    dbState.selectQueue = [[ownSprint()], [{ listId: "list-A" }]];

    const result = await getDefaultListForSprint(
      "ws-1",
      "space-A",
      "sprint-A"
    );

    expect(result).toEqual({ listId: "list-A" });
  });
});
