import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { task } from "@/db/schema";
import type { Actor } from "@/lib/services/actor";
import type { TaskContext } from "@/lib/services/task-context";

const h = vi.hoisted(() => ({
  updates: [] as { table: unknown; set: Record<string, unknown> }[],
  updateWheres: [] as unknown[],
  // Rows the next update returns; empty means no row matched the guard.
  updateQueue: [] as unknown[][],
  perms: {} as Record<string, "view" | "edit" | "full_access">,
  ctxs: {} as Record<string, unknown>,
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/workspace-limits", () => ({ requireTaskCapacity: vi.fn() }));
vi.mock("@/lib/space-recipients", () => ({ spaceRecipientUserIds: vi.fn() }));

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
    getSpacePermission: vi.fn(),
    requireViewAccess: vi.fn(),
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
    select: vi.fn(),
    update: vi.fn((table: unknown) => {
      const chain: Record<string, unknown> = {};
      chain.set = (set: Record<string, unknown>) => {
        h.updates.push({ table, set });
        return chain;
      };
      chain.where = (w: unknown) => {
        h.updateWheres.push(w);
        return chain;
      };
      chain.returning = () => Promise.resolve(h.updateQueue.shift() ?? []);
      return chain;
    }),
  },
}));

import { archiveTask, unarchiveTask } from "@/lib/services/task-service";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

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

const webUser = (): Actor => actor({ source: "web", tokenId: undefined });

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

beforeEach(() => {
  vi.clearAllMocks();
  h.updates.length = 0;
  h.updateWheres.length = 0;
  h.updateQueue.length = 0;
  h.perms = { "sp-1": "edit" };
  h.ctxs = { t1: ctx() };
});

describe("archiveTask", () => {
  it("archive needs Edit and clears the pin fields", async () => {
    h.perms = { "sp-1": "view" };
    expect(await archiveTask(actor(), "t1")).toEqual({ error: "Forbidden" });
    expect(h.updates).toHaveLength(0);

    h.perms = { "sp-1": "edit" };
    h.updateQueue.push([{ id: "t1" }]);
    expect(await archiveTask(webUser(), "t1")).toEqual({
      ok: true,
      changed: true,
    });
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].table).toBe(task);
    expect(h.updates[0].set).toMatchObject({
      isArchived: true,
      isPinnedToList: false,
      pinnedToListBy: null,
      pinnedToListAt: null,
      pinnedToListOrder: null,
    });
    expect(h.updates[0].set.archivedAt).toBeInstanceOf(Date);
    expect(h.updates[0].set.updatedAt).toBeInstanceOf(Date);
    // The guard: this task, not in the Trash, not already archived.
    const where = render(h.updateWheres[0]);
    expect(where.sql).toContain('"task"."id" = $1');
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.sql).toContain('"task"."is_archived" = $2');
    expect(where.params).toEqual(["t1", false]);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "task_archived",
      {}
    );
  });

  it("archiving an archived task changes nothing and logs nothing", async () => {
    h.updateQueue.push([]);
    expect(await archiveTask(actor(), "t1")).toEqual({
      ok: true,
      changed: false,
    });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("an agent write logs with withActorSource", async () => {
    h.updateQueue.push([{ id: "t1" }]);
    await archiveTask(agentActor(), "t1");
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "task_archived",
      { source: "mcp", agentId: "ag1" }
    );
  });

  it("a read-only token is refused", async () => {
    const res = await archiveTask(actor({ scope: "read" }), "t1");
    expect(res).toEqual({
      error: expect.stringContaining("read-only"),
    });
    expect(h.updates).toHaveLength(0);
  });

  it("a trashed task is Task not found", async () => {
    h.ctxs = {};
    expect(await archiveTask(actor(), "t1")).toEqual({
      error: "Task not found",
    });
    expect(h.updates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("refreshes the list path with the taskId only when changed", async () => {
    h.updateQueue.push([{ id: "t1" }]);
    await archiveTask(actor(), "t1");
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: "t1" }
    );

    h.refreshWorkspace.mockClear();
    h.updateQueue.push([]);
    await archiveTask(actor(), "t1");
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a listless task refreshes the project and workspace paths", async () => {
    h.ctxs = { t1: ctx({ listId: null }) };
    h.updateQueue.push([{ id: "t1" }]);
    await archiveTask(webUser(), "t1");
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1", "/ws-1"],
      { taskId: "t1" }
    );
  });
});

describe("unarchiveTask", () => {
  it("unarchive mirrors archive", async () => {
    h.perms = { "sp-1": "view" };
    expect(await unarchiveTask(actor(), "t1")).toEqual({ error: "Forbidden" });
    expect(await unarchiveTask(actor({ scope: "read" }), "t1")).toEqual({
      error: expect.stringContaining("read-only"),
    });
    h.perms = { "sp-1": "edit" };

    h.updateQueue.push([{ id: "t1" }]);
    expect(await unarchiveTask(agentActor(), "t1")).toEqual({
      ok: true,
      changed: true,
    });
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].set).toMatchObject({
      isArchived: false,
      archivedAt: null,
    });
    // The guard flips: only an archived task changes.
    const where = render(h.updateWheres[0]);
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.params).toEqual(["t1", true]);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "task_unarchived",
      { source: "mcp", agentId: "ag1" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: "t1" }
    );

    h.writeActivityLog.mockClear();
    h.refreshWorkspace.mockClear();
    h.updateQueue.push([]);
    expect(await unarchiveTask(actor(), "t1")).toEqual({
      ok: true,
      changed: false,
    });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();

    h.ctxs = {};
    expect(await unarchiveTask(actor(), "t1")).toEqual({
      error: "Task not found",
    });
  });
});
