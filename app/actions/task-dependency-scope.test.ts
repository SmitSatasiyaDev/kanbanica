import { beforeEach, describe, expect, it, vi } from "vitest";
import { effectiveTaskSpaceId } from "@/lib/services/task-context";
import { authz, dbState, dependencyRow, taskCtx } from "@/test/authz-mock";

// Cross-tenant checks for task dependencies. The caller is OWNER of ws-1; the
// victim task and dependency live in ws-2 / space-V.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  inArray: vi.fn(),
}));

// The mocked db never evaluates WHERE, so the accessible-spaces filter is
// proved by recording the `inArray` condition. The real builder still runs.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.inArray.mockImplementation(actual.inArray);
  return { ...actual, inArray: h.inArray };
});

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (importOriginal) =>
  (await import("@/test/authz-mock")).taskContextMock(importOriginal)
);

import {
  addDependency,
  removeDependency,
  searchTasksForDependency,
} from "@/app/actions/task-dependency";

const ownCtx = (o: Record<string, unknown> = {}) =>
  taskCtx({
    taskId: "task-A",
    workspaceId: "ws-1",
    spaceId: "space-A",
    listId: "list-A",
    title: "Mine",
    ...o,
  });

beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.clearAllMocks();
  h.inArray.mockClear();
  h.getSession.mockResolvedValue({
    user: { id: "user-1", name: "Mallory", email: "m@example.com" },
  });
  authz.memberships = { "ws-1": "OWNER" };
  authz.spaces = { "space-A": "ws-1", "space-V": "ws-2" };
});

describe("addDependency", () => {
  it("cannot attach a dependency to a ws-2 task", async () => {
    // The caller names their own workspace and space but a victim task id.
    authz.resolveTaskContext.mockResolvedValue(taskCtx());

    const res = await addDependency(
      "ws-1",
      "space-A",
      "list-A",
      "task-V",
      "task-A"
    );

    expect(res).toEqual({ error: "Task not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("guest cannot target task-B in private space-B", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    authz.spaces = { "space-A": "ws-1", "space-B": "ws-1" };
    authz.perms = { "ws-1/space-A": "edit" };
    authz.resolveTaskContext.mockImplementation(async (id: string) =>
      id === "task-A"
        ? ownCtx()
        : ownCtx({ taskId: "task-B", spaceId: "space-B", title: "Secret" })
    );

    const res = await addDependency(
      "ws-1",
      "space-A",
      "list-A",
      "task-A",
      "task-B"
    );

    expect(res).toEqual({ error: "Target task not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a ws-2 target the caller is not a member of reads as not found", async () => {
    // Same answer as a missing task: the error must not reveal that the id
    // exists in another workspace.
    authz.resolveTaskContext.mockImplementation(async (id: string) =>
      id === "task-A" ? ownCtx() : taskCtx()
    );

    const res = await addDependency(
      "ws-1",
      "space-A",
      "list-A",
      "task-A",
      "task-V"
    );

    expect(res).toEqual({ error: "Target task not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("keeps refusing a cross-workspace target the caller can see", async () => {
    authz.memberships = { "ws-1": "OWNER", "ws-2": "OWNER" };
    authz.resolveTaskContext.mockImplementation(async (id: string) =>
      id === "task-A" ? ownCtx() : taskCtx()
    );

    const res = await addDependency(
      "ws-1",
      "space-A",
      "list-A",
      "task-A",
      "task-V"
    );

    expect(res).toEqual({
      error: "Cross-workspace dependencies are not allowed",
    });
    expect(dbState.writes).toEqual([]);
  });

  it("adds a dependency between two own tasks and logs the target title", async () => {
    authz.resolveTaskContext.mockImplementation(async (id: string) =>
      id === "task-A"
        ? ownCtx()
        : ownCtx({ taskId: "task-A2", title: "Other mine" })
    );
    // existing-dependency check, then the cycle walk finds nothing
    dbState.selectQueue = [[], []];

    const res = await addDependency(
      "ws-1",
      "space-A",
      "list-A",
      "task-A",
      "task-A2"
    );

    expect(res).toHaveProperty("dependencyId");
    expect(dbState.writes.filter((w) => w.op === "insert")).toHaveLength(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-A",
      "user-1",
      "dependency_added",
      expect.objectContaining({ depends_on_task_title: "Other mine" })
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/space-A/list/list-A"],
      { taskId: "task-A" }
    );
  });

  it("leaves the title of a target in another project out of the activity row", async () => {
    authz.spaces = { "space-A": "ws-1", "space-B": "ws-1" };
    authz.resolveTaskContext.mockImplementation(async (id: string) =>
      id === "task-A"
        ? ownCtx()
        : ownCtx({ taskId: "task-B", spaceId: "space-B", title: "Other project" })
    );
    dbState.selectQueue = [[], []];

    const res = await addDependency(
      "ws-1",
      "space-A",
      "list-A",
      "task-A",
      "task-B"
    );

    expect(res).toHaveProperty("dependencyId");
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-A",
      "user-1",
      "dependency_added",
      { dependsOnTaskId: "task-B" }
    );
  });
});

describe("removeDependency", () => {
  it("cannot delete a ws-2 dependency", async () => {
    dbState.selectQueue = [[dependencyRow()]];
    authz.resolveTaskContext.mockResolvedValue(taskCtx());

    const res = await removeDependency(
      "ws-1",
      "space-A",
      "list-A",
      "dep-V",
      "task-A"
    );

    expect(res).toEqual({ error: "Dependency not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("deletes an own dependency and logs on the dependency's own task", async () => {
    dbState.selectQueue = [
      [dependencyRow({ taskId: "task-A", dependsOnTaskId: "task-A2" })],
      [
        {
          dependsOnTaskId: "task-A2",
          title: "Other mine",
          spaceId: "space-A",
        },
      ],
    ];
    authz.resolveTaskContext.mockResolvedValue(ownCtx());

    // The caller's taskId argument is ignored: the log goes on ctx.taskId.
    const res = await removeDependency(
      "ws-1",
      "space-A",
      "list-A",
      "dep-V",
      "task-other"
    );

    expect(res).toEqual({ ok: true });
    expect(dbState.writes.filter((w) => w.op === "delete")).toHaveLength(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-A",
      "user-1",
      "dependency_removed",
      { dependsOnTaskId: "task-A2", depends_on_task_title: "Other mine" }
    );
  });

  it("leaves the title of a blocker in another project out of the activity row", async () => {
    dbState.selectQueue = [
      [dependencyRow({ taskId: "task-A", dependsOnTaskId: "task-B" })],
      [{ dependsOnTaskId: "task-B", title: "Secret", spaceId: "space-B" }],
    ];
    authz.resolveTaskContext.mockResolvedValue(ownCtx());

    await removeDependency("ws-1", "space-A", "list-A", "dep-1", "task-A");

    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-A",
      "user-1",
      "dependency_removed",
      { dependsOnTaskId: "task-B" }
    );
  });
});

describe("searchTasksForDependency", () => {
  const own = { id: "task-A2", title: "Own", seqNumber: 2, spaceId: "space-A" };

  // The caller is a MEMBER with edit on space-A. space-B exists in the same
  // workspace but is private and the caller was not added to it.
  beforeEach(() => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "edit" };
    authz.spaces = { "space-A": "ws-1", "space-B": "ws-1" };
    dbState.selectQueue = [[own]];
  });

  // `inArray(effectiveTaskSpaceId, ids)` calls, one per query the action built.
  const spaceFilters = () =>
    h.inArray.mock.calls.filter(
      (args: unknown[]) => args[0] === effectiveTaskSpaceId
    );

  it("empty query: only searches spaces the caller can reach", async () => {
    const res = await searchTasksForDependency("ws-1", "space-A", "", "task-A");

    expect(res).toEqual({ tasks: [own] });
    expect(spaceFilters()).toHaveLength(1);
    expect(spaceFilters()[0][1]).toEqual(["space-A"]);
  });

  it("typed query: only searches spaces the caller can reach", async () => {
    const res = await searchTasksForDependency(
      "ws-1",
      "space-A",
      "own",
      "task-A"
    );

    expect(res).toEqual({ tasks: [own] });
    expect(spaceFilters()).toHaveLength(1);
    expect(spaceFilters()[0][1]).toEqual(["space-A"]);
  });

  it("refuses a space the caller cannot access", async () => {
    const res = await searchTasksForDependency("ws-2", "space-V", "x", "t");

    expect(res).toEqual({ error: "Unauthorized" });
  });
});
