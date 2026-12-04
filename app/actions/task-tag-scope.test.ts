import { beforeEach, describe, expect, it, vi } from "vitest";

// Tag actions must derive the task's location from the task row, ignore the
// workspace / project / list ids the client sends, and only attach a tag that
// belongs to the task's own workspace.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  refreshWorkspace: vi.fn(),
  writeActivityLog: vi.fn(),
  createNotifications: vi.fn(),
  requireTaskCapacity: vi.fn(),
  eq: vi.fn(),
  and: vi.fn(),
  inArray: vi.fn(),
}));

// Record the conditions the code builds; the real builders still run.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.and.mockImplementation(actual.and);
  h.inArray.mockImplementation(actual.inArray);
  return { ...actual, eq: h.eq, and: h.and, inArray: h.inArray };
});

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/trash", () => ({ deleteStorageForTasks: vi.fn() }));
vi.mock("@/lib/workspace-limits", () => ({
  requireTaskCapacity: h.requireTaskCapacity,
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (orig) =>
  (await import("@/test/authz-mock")).taskContextMock(orig)
);

import { tag } from "@/db/schema";
import { db } from "@/lib/db";
import { webActor } from "@/lib/services/actor";
import { createTask } from "@/lib/services/task-service";
import {
  addTaskTag,
  getWorkspaceTags,
  removeTaskTag,
} from "@/app/actions/task-tag";
import { authz, dbState, tagRow, taskCtx } from "@/test/authz-mock";

const session = { user: { id: "u1", name: "Dana", email: "dana@x.io" } };

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.getSession.mockReset();
  h.refreshWorkspace.mockReset();
  h.writeActivityLog.mockReset();
  h.createNotifications.mockReset();
  h.requireTaskCapacity.mockReset();
  h.getSession.mockResolvedValue(session);
  h.requireTaskCapacity.mockResolvedValue({ seqBase: 0 });
  h.eq.mockClear();
  h.and.mockClear();
  h.inArray.mockClear();
});

// The recorded `eq` / `inArray` call that built this condition, or null.
const builtBy = (fn: typeof h.eq, cond: unknown) => {
  const i = fn.mock.results.findIndex((r) => r.value === cond);
  return i === -1 ? null : fn.mock.calls[i];
};

// True when some `and(...)` combined `eq(column, value)` with
// `inArray(inColumn, values)`.
function builtAndWithIn(
  [column, value]: [unknown, unknown],
  [inColumn, values]: [unknown, unknown[]]
) {
  return h.and.mock.calls.some(
    (args: unknown[]) =>
      args.some((a) => {
        const c = builtBy(h.eq, a);
        return c !== null && c[0] === column && c[1] === value;
      }) &&
      args.some((a) => {
        const c = builtBy(h.inArray, a);
        return (
          c !== null &&
          c[0] === inColumn &&
          JSON.stringify(c[1]) === JSON.stringify(values)
        );
      })
  );
}

const ownTask = (o: Record<string, unknown> = {}) =>
  taskCtx({
    taskId: "task-A",
    workspaceId: "ws-1",
    spaceId: "space-A",
    listId: "list-A",
    statusId: "status-A",
    ...o,
  });

describe("task tag actions", () => {
  it("addTaskTag: OWNER of ws-1 cannot tag a ws-2 task", async () => {
    authz.memberships = { "ws-1": "OWNER" };
    authz.perms = { "ws-1/space-A": "full_access" };
    authz.resolveTaskContext.mockResolvedValue(taskCtx());

    expect(
      await addTaskTag("ws-1", "space-A", "list-A", "task-V", "tag-V")
    ).toEqual({ error: "Task not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("addTaskTag: a tag from another workspace is refused", async () => {
    authz.perms = { "ws-1/space-A": "full_access" };
    authz.resolveTaskContext.mockResolvedValue(ownTask());
    dbState.selectQueue = [[tagRow()]];

    expect(
      await addTaskTag("ws-1", "space-A", "list-A", "task-A", "tag-V")
    ).toEqual({ error: "Tag not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("removeTaskTag: a tag from another workspace is refused", async () => {
    authz.perms = { "ws-1/space-A": "full_access" };
    authz.resolveTaskContext.mockResolvedValue(ownTask());
    dbState.selectQueue = [[tagRow()]];

    expect(
      await removeTaskTag("ws-1", "space-A", "list-A", "task-A", "tag-V")
    ).toEqual({ error: "Tag not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("removeTaskTag: guest S1 cannot untag task-B in private space-B", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    authz.perms = { "ws-1/space-A": "edit" };
    authz.spaces = { "space-B": "ws-1" };
    authz.resolveTaskContext.mockResolvedValue(
      ownTask({ taskId: "task-B", spaceId: "space-B", listId: "list-B" })
    );

    expect(
      await removeTaskTag("ws-1", "space-A", "list-A", "task-B", "tag-A")
    ).toEqual({ error: "Task not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("addTaskTag: stale caller ids are ignored", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    authz.resolveTaskContext.mockResolvedValue(ownTask());
    dbState.selectQueue = [[tagRow({ tagId: "tag-A", workspaceId: "ws-1" })]];

    expect(
      await addTaskTag("ws-9", "space-Z", "list-Z", "task-A", "tag-A")
    ).toEqual({ ok: true });
    expect(dbState.writes).toHaveLength(1);
    expect(dbState.writes[0].op).toBe("insert");
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-A",
      "u1",
      "tag_added",
      { tagName: "urgent" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace.mock.calls[0][0]).toBe("ws-1");
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/space-A/list/list-A"],
      { taskId: "task-A" }
    );
  });

  it("getWorkspaceTags: non-member gets Unauthorized", async () => {
    authz.memberships = {};

    expect(await getWorkspaceTags("ws-2")).toEqual({ error: "Unauthorized" });
    expect(db.select).not.toHaveBeenCalled();
  });
});

describe("createTask service tag check", () => {
  it("createTask: a tag from another workspace is refused", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    // The tag lookup scoped to ws-1 finds nothing for tag-V.
    dbState.selectQueue = [[]];

    expect(
      await createTask(webActor(session), {
        workspaceId: "ws-1",
        spaceId: "space-A",
        listId: null,
        title: "New task",
        tagIds: ["tag-V"],
      })
    ).toEqual({ error: "Tag not found" });
    expect(dbState.writes).toEqual([]);
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    // The lookup itself is scoped to the task's workspace.
    expect(
      builtAndWithIn([tag.workspaceId, "ws-1"], [tag.id, ["tag-V"]])
    ).toBe(true);
  });

  it("createTask: tags of the same workspace are accepted", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue = [[{ id: "tag-A" }]];

    const res = await createTask(webActor(session), {
      workspaceId: "ws-1",
      spaceId: "space-A",
      listId: null,
      title: "New task",
      tagIds: ["tag-A"],
    });
    expect(res).toHaveProperty("taskId");
  });
});
