import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";
import type { TaskContext } from "@/lib/services/task-context";
import {
  DUPLICATE_ALREADY_ERROR,
  DUPLICATE_CHAIN_ERROR,
} from "@/lib/task-links";

const h = vi.hoisted(() => ({
  // What ran, in order.
  order: [] as string[],
  perms: {} as Record<string, "view" | "edit" | "full_access">,
  ctxs: {} as Record<string, unknown>,
  // The next selects' rows (the duplicated-of task's title and number).
  selectQueue: [] as unknown[][],
  cancelledId: null as string | null,
  linkTasks: vi.fn(),
  setTaskStatus: vi.fn(),
  createComment: vi.fn(),
  statusIdByRole: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({
  writeActivityLog: (...args: unknown[]) => {
    h.order.push("log");
    return h.writeActivityLog(...args);
  },
}));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/status-landing", () => ({
  statusIdByRole: (...args: unknown[]) => {
    h.order.push("cancelled-lookup");
    return h.statusIdByRole(...args);
  },
}));
vi.mock("@/lib/services/task-link-service", () => ({
  linkTasks: (...args: unknown[]) => {
    h.order.push("link");
    return h.linkTasks(...args);
  },
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/workspace-limits", () => ({ requireTaskCapacity: vi.fn() }));
vi.mock("@/lib/space-recipients", () => ({ spaceRecipientUserIds: vi.fn() }));
// The real module supplies NO_LIST_ERROR; only the status move is replaced.
vi.mock("@/lib/services/task-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-service")>();
  return {
    ...actual,
    setTaskStatus: (...args: unknown[]) => {
      h.order.push("status");
      return h.setTaskStatus(...args);
    },
  };
});
vi.mock("@/lib/services/comment-service", () => ({
  createComment: (...args: unknown[]) => {
    h.order.push("comment");
    return h.createComment(...args);
  },
}));

vi.mock("@/lib/permissions", () => {
  const order = { view: 0, edit: 1, full_access: 2 } as const;
  return {
    hasPermissionLevel: (p: keyof typeof order, min: keyof typeof order) =>
      order[p] >= order[min],
    requireEditAccess: vi.fn(async (_u: string, _w: string, space: string) => {
      const level = h.perms[space];
      return level && order[level] >= order.edit
        ? null
        : { error: "Forbidden" };
    }),
    canAccessSpace: vi.fn(async () => true),
    getAccessibleSpaceIds: vi.fn(async () => []),
    getWorkspaceMembership: vi.fn(async () => ({
      role: "MEMBER",
      status: "ACTIVE",
    })),
  };
});

vi.mock("@/lib/services/task-context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-context")>();
  return {
    ...actual,
    resolveTaskContext: vi.fn(async (id: string) => h.ctxs[id] ?? null),
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      const rows = h.selectQueue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      for (const m of ["from", "where", "limit"]) {
        chain[m] = () => chain;
      }
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(rows).then(resolve);
      return chain;
    }),
  },
}));

import {
  CANCELLED_STATUS_MISSING_ERROR,
  markDuplicate,
} from "@/lib/services/duplicate-service";
import { NO_LIST_ERROR } from "@/lib/services/task-service";

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "U",
  email: "u@x.io",
  source: "mcp",
  tokenId: "tok",
  scope: "write",
  workspaceId: null,
  ...over,
});

const agentActor = () =>
  actor({
    agent: {
      id: "ag1",
      name: "Bot",
      image: null,
      workspaceId: "ws-1",
      grants: { "sp-1": "edit" },
    },
  });

const ctx = (over: Partial<TaskContext> = {}): TaskContext => ({
  taskId: "t1",
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: "l1",
  statusId: "s1",
  title: "Task A",
  externalRef: null,
  ...over,
});

const CANCELLED = { id: "cancel-1", name: "Cancelled", type: "CLOSED" };
const CURRENT_TODO = { id: "s1", name: "To do", type: "OPEN", role: "todo" };
const COMMENT = { type: "doc", content: [] };
const INPUT = { taskId: "t1", duplicateOfTaskId: "t2" };

beforeEach(() => {
  vi.clearAllMocks();
  h.order.length = 0;
  h.selectQueue.length = 0;
  h.perms = { "sp-1": "edit" };
  // The original is in the same project as the duplicate.
  h.ctxs = { t1: ctx(), t2: ctx({ taskId: "t2", title: "Original" }) };
  h.statusIdByRole.mockResolvedValue("cancel-1");
  h.linkTasks.mockResolvedValue({ ok: true, changed: true });
  h.setTaskStatus.mockResolvedValue({
    ok: true,
    status: CANCELLED,
    changed: true,
  });
  h.createComment.mockResolvedValue({ ok: true, commentId: "c1" });
  // The task's current status (read before the move), then the original.
  h.selectQueue.push([{ ...CURRENT_TODO }]);
  h.selectQueue.push([{ title: "Original", seqNumber: 12 }]);
});

describe("markDuplicate", () => {
  it("no cancelled-role status refuses before linking", async () => {
    h.statusIdByRole.mockResolvedValue(null);
    const res = await markDuplicate(actor(), { ...INPUT, comment: COMMENT });
    expect(res).toEqual({ error: CANCELLED_STATUS_MISSING_ERROR });
    expect(CANCELLED_STATUS_MISSING_ERROR).toBe(
      "This list has no Cancelled status. Give a closed status the role cancelled first."
    );
    expect(h.statusIdByRole).toHaveBeenCalledWith(
      expect.anything(),
      "l1",
      "cancelled"
    );
    // No write of any kind was recorded.
    expect(h.linkTasks).not.toHaveBeenCalled();
    expect(h.setTaskStatus).not.toHaveBeenCalled();
    expect(h.createComment).not.toHaveBeenCalled();
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("links duplicate_of, then moves to the first cancelled status", async () => {
    const a = actor();
    const res = await markDuplicate(a, { ...INPUT, comment: COMMENT });
    expect(res).toEqual({
      ok: true,
      changed: true,
      linked: true,
      status: CANCELLED,
      commentId: "c1",
    });
    expect(h.linkTasks).toHaveBeenCalledWith(a, {
      taskId: "t1",
      targetTaskId: "t2",
      type: "duplicate_of",
    });
    expect(h.setTaskStatus).toHaveBeenCalledWith(a, "t1", "cancel-1", {
      sameListOnly: true,
    });
    expect(h.createComment).toHaveBeenCalledWith(a, "t1", { body: COMMENT });
    expect(h.order).toEqual([
      "cancelled-lookup",
      "link",
      "status",
      "comment",
      "log",
    ]);
  });

  it("a repeat changes nothing and posts no second comment", async () => {
    h.linkTasks.mockResolvedValue({ ok: true, changed: false });
    h.setTaskStatus.mockResolvedValue({
      ok: true,
      status: CANCELLED,
      changed: false,
    });
    const res = await markDuplicate(actor(), { ...INPUT, comment: COMMENT });
    expect(res).toEqual({
      ok: true,
      changed: false,
      linked: false,
      status: CANCELLED,
      commentId: null,
    });
    expect(h.createComment).not.toHaveBeenCalled();
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  describe("a task already in a cancelled-role status", () => {
    // The list has two cancelled-role statuses; statusIdByRole answers the
    // first, the task sits in the second.
    const DROPPED = {
      id: "cancel-2",
      name: "Dropped",
      type: "CLOSED",
      role: "cancelled",
    };
    beforeEach(() => {
      h.ctxs = { t1: ctx({ statusId: "cancel-2" }) };
      h.selectQueue.length = 0;
      h.selectQueue.push([{ ...DROPPED }]);
      h.selectQueue.push([{ title: "Original", seqNumber: 12 }]);
    });

    it("a repeat does not move it, comment or log again", async () => {
      h.linkTasks.mockResolvedValue({ ok: true, changed: false });
      const res = await markDuplicate(actor(), { ...INPUT, comment: COMMENT });
      expect(res).toEqual({
        ok: true,
        changed: false,
        linked: false,
        status: { id: "cancel-2", name: "Dropped", type: "CLOSED" },
        commentId: null,
      });
      expect(h.setTaskStatus).not.toHaveBeenCalled();
      expect(h.createComment).not.toHaveBeenCalled();
      expect(h.writeActivityLog).not.toHaveBeenCalled();
      expect(h.refreshWorkspace).not.toHaveBeenCalled();
    });

    it("a new link still counts as a change without moving it", async () => {
      const res = await markDuplicate(actor(), { ...INPUT, comment: COMMENT });
      expect(res).toMatchObject({
        ok: true,
        changed: true,
        linked: true,
        status: { id: "cancel-2", name: "Dropped", type: "CLOSED" },
        commentId: "c1",
      });
      expect(h.setTaskStatus).not.toHaveBeenCalled();
      expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    });
  });

  it("finishes a half-done call: the link exists, only the status moves", async () => {
    h.linkTasks.mockResolvedValue({ ok: true, changed: false });
    const res = await markDuplicate(actor(), { ...INPUT, comment: COMMENT });
    expect(res).toMatchObject({
      ok: true,
      changed: true,
      linked: false,
      commentId: "c1",
    });
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["chain", DUPLICATE_CHAIN_ERROR],
    ["other target", DUPLICATE_ALREADY_ERROR],
  ])("link errors pass through: %s", async (_name, error) => {
    h.linkTasks.mockResolvedValue({ error });
    const res = await markDuplicate(actor(), { ...INPUT, comment: COMMENT });
    expect(res).toEqual({ error });
    expect(h.setTaskStatus).not.toHaveBeenCalled();
    expect(h.createComment).not.toHaveBeenCalled();
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a status error after the link is returned and posts nothing", async () => {
    h.setTaskStatus.mockResolvedValue({ error: "Status not found" });
    const res = await markDuplicate(actor(), { ...INPUT, comment: COMMENT });
    expect(res).toEqual({ error: "Status not found" });
    expect(h.createComment).not.toHaveBeenCalled();
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("logs marked_duplicate once", async () => {
    await markDuplicate(actor(), INPUT);
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "marked_duplicate",
      {
        source: "mcp",
        duplicateOfTaskId: "t2",
        target_title: "Original",
        target_number: 12,
      }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: "t1" }
    );
  });

  it("leaves the original's title and number out when it is in another project", async () => {
    h.ctxs = {
      t1: ctx(),
      t2: ctx({ taskId: "t2", spaceId: "sp-2", title: "Secret plan" }),
    };
    await markDuplicate(actor(), INPUT);
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "marked_duplicate",
      { source: "mcp", duplicateOfTaskId: "t2" }
    );
  });

  it("leaves the names out when the original does not resolve", async () => {
    h.ctxs = { t1: ctx() };
    await markDuplicate(actor(), INPUT);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "marked_duplicate",
      { source: "mcp", duplicateOfTaskId: "t2" }
    );
  });

  it("an agent write carries its id into the log", async () => {
    await markDuplicate(agentActor(), INPUT);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "marked_duplicate",
      expect.objectContaining({ source: "mcp", agentId: "ag1" })
    );
  });

  it("posts no comment when none is given", async () => {
    const res = await markDuplicate(actor(), INPUT);
    expect(h.createComment).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: true, changed: true, commentId: null });
  });

  it("a failed comment is best effort: the call still succeeds and logs", async () => {
    h.createComment.mockResolvedValue({ error: "Task not found" });
    const res = await markDuplicate(actor(), { ...INPUT, comment: COMMENT });
    expect(res).toMatchObject({ ok: true, changed: true, commentId: null });
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
  });

  it("a listless task gets the no-list error", async () => {
    h.ctxs = { t1: ctx({ listId: null }) };
    const res = await markDuplicate(actor(), INPUT);
    expect(res).toEqual({ error: NO_LIST_ERROR });
    expect(h.statusIdByRole).not.toHaveBeenCalled();
    expect(h.linkTasks).not.toHaveBeenCalled();
  });

  it("a read-only token is refused", async () => {
    const res = await markDuplicate(actor({ scope: "read" }), INPUT);
    expect(res).toEqual({ error: "This token is read-only." });
    expect(h.statusIdByRole).not.toHaveBeenCalled();
    expect(h.linkTasks).not.toHaveBeenCalled();
  });

  it("a missing task is Task not found", async () => {
    h.ctxs = {};
    expect(await markDuplicate(actor(), INPUT)).toEqual({
      error: "Task not found",
    });
    expect(h.linkTasks).not.toHaveBeenCalled();
  });

  it("needs Edit on the task", async () => {
    h.perms = { "sp-1": "view" };
    expect(await markDuplicate(actor(), INPUT)).toEqual({
      error: "Forbidden",
    });
    expect(h.statusIdByRole).not.toHaveBeenCalled();
    expect(h.linkTasks).not.toHaveBeenCalled();
  });
});
