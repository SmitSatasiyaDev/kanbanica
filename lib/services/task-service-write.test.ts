import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  wheres: [] as unknown[],
  limits: [] as number[],
  orderBys: [] as unknown[][],
  updateSets: [] as unknown[],
  txInserts: [] as { table: unknown; values: unknown }[],
  inserts: [] as unknown[],
  deletes: [] as unknown[],
  deleteWheres: [] as unknown[],
  order: [] as string[],
  // Users who can see the project (everyone else cannot).
  canSee: new Set<string>(),
  memberships: {} as Record<string, { role: string; status: string } | null>,
  requireEditAccess: vi.fn(),
  requireTaskCapacity: vi.fn(),
  resolveTaskContext: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
  storageDelete: vi.fn(),
  spaceRecipients: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: h.storageDelete },
}));
vi.mock("@/lib/workspace-limits", () => ({
  requireTaskCapacity: h.requireTaskCapacity,
}));
vi.mock("@/lib/space-recipients", () => ({
  spaceRecipientUserIds: h.spaceRecipients,
}));
vi.mock("@/lib/permissions", () => ({
  hasPermissionLevel: vi.fn(),
  getSpacePermission: vi.fn(),
  requireViewAccess: vi.fn(),
  requireEditAccess: h.requireEditAccess,
  canAccessSpace: vi.fn(async (userId: string) => h.canSee.has(userId)),
  getWorkspaceMembership: vi.fn(
    async (_u: string, ws: string) => h.memberships[ws] ?? null
  ),
  getAccessibleSpaceIds: vi.fn(async () => []),
}));
vi.mock("@/lib/services/task-context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-context")>();
  return { ...actual, resolveTaskContext: h.resolveTaskContext };
});

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "leftJoin", "innerJoin"]) {
    chain[m] = () => chain;
  }
  chain.orderBy = (...o: unknown[]) => {
    h.orderBys.push(o);
    return chain;
  };
  chain.where = (w: unknown) => {
    h.wheres.push(w);
    return chain;
  };
  chain.limit = (n: number) => {
    h.limits.push(n);
    return Promise.resolve(rows);
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

// Any write chain: records `.values()` and resolves when awaited.
function writeChain(record: unknown[], table?: unknown) {
  const chain: Record<string, unknown> = {};
  for (const m of [
    "where",
    "onConflictDoNothing",
    "onConflictDoUpdate",
    "returning",
  ]) {
    chain[m] = () => chain;
  }
  chain.set = (v: unknown) => {
    h.updateSets.push(v);
    return chain;
  };
  chain.values = (v: unknown) => {
    record.push(table === undefined ? v : { table, values: v });
    h.order.push("insert");
    return chain;
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve([]).then(resolve);
  return chain;
}

const tx = {
  insert: vi.fn((table: unknown) => writeChain(h.txInserts, table)),
  select: vi.fn(selectChain),
};

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    insert: vi.fn(() => writeChain(h.inserts)),
    update: vi.fn(() => writeChain([])),
    delete: vi.fn(() => {
      const chain = writeChain(h.deletes);
      chain.where = (w: unknown) => {
        h.deleteWheres.push(w);
        return chain;
      };
      return chain;
    }),
    transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  },
}));

import { task, taskAgentAssignee, taskAssignee, taskTag } from "@/db/schema";
import { db } from "@/lib/db";
import {
  EXTERNAL_REF_INVALID_ERROR,
  EXTERNAL_REF_NEEDS_LIST_ERROR,
  EXTERNAL_REF_TAKEN_ERROR,
} from "@/lib/external-ref";
import {
  getAccessibleSpaceIds,
  getSpacePermission,
  hasPermissionLevel,
} from "@/lib/permissions";
import { encodeCursor } from "@/lib/services/cursor";
import {
  assignTask,
  completeTask,
  createSubtask,
  createTask,
  listDescriptionAttachments,
  listMyTasks,
  resolveProjectUsers,
  resolveTaskMentionTargets,
  searchTasks,
  setTaskStatus,
  updateTask,
  waitingActorName,
} from "@/lib/services/task-service";
import { EPIC_SUBTASK_ERROR, INVALID_TYPE_ERROR } from "@/lib/task-types";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "Dana",
  email: "dana@x.io",
  source: "mcp",
  tokenId: "tok",
  scope: "write",
  workspaceId: null,
  ...over,
});
const web = () => actor({ source: "web", tokenId: undefined });

const LIMIT_ERROR = {
  error: "Workspace task limit reached (10).",
  code: "TASK_LIMIT_REACHED",
};

const base = {
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: null,
  title: "  New task  ",
};

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.wheres.length = 0;
  h.limits.length = 0;
  h.orderBys.length = 0;
  h.updateSets.length = 0;
  h.txInserts.length = 0;
  h.inserts.length = 0;
  h.deletes.length = 0;
  h.deleteWheres.length = 0;
  h.order.length = 0;
  h.canSee = new Set(["u1", "u2", "u3"]);
  h.memberships = { "ws-1": { role: "MEMBER", status: "ACTIVE" } };
  h.requireEditAccess.mockResolvedValue(null);
  h.storageDelete.mockResolvedValue(undefined);
  h.requireTaskCapacity.mockImplementation(async () => {
    h.order.push("capacity");
    return { seqBase: 41 };
  });
  h.resolveTaskContext.mockResolvedValue({
    taskId: "t1",
    workspaceId: "ws-1",
    spaceId: "sp-1",
    listId: "l1",
    statusId: "s1",
    title: "Task",
  });
  h.spaceRecipients.mockResolvedValue(["u1", "u2", "u9"]);
});

describe("createTask", () => {
  it("checks the task limit first inside the transaction and passes its error through", async () => {
    h.requireTaskCapacity.mockResolvedValue(LIMIT_ERROR);
    const res = await createTask(actor(), base);
    expect(res).toEqual(LIMIT_ERROR);
    expect(h.requireTaskCapacity).toHaveBeenCalledWith(tx, "ws-1", 1);
    expect(h.txInserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("uses the reserved task number and records the source in the activity", async () => {
    const res = await createTask(actor(), base);
    expect(res).toHaveProperty("taskId");
    expect(h.order.slice(0, 2)).toEqual(["capacity", "insert"]);
    expect(h.txInserts[0].values).toMatchObject({
      seqNumber: 42,
      orderIndex: 42_000,
      title: "New task",
      reporterId: "u1",
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      expect.any(String),
      "u1",
      "task_created",
      { title: "New task", source: "mcp" }
    );
  });

  it("keeps the web activity meta exactly as before", async () => {
    await createTask(web(), base);
    expect(h.writeActivityLog.mock.calls[0][3]).toEqual({ title: "New task" });
  });

  it("is refused for a read-only token before anything is checked", async () => {
    expect(await createTask(actor({ scope: "read" }), base)).toEqual({
      error: "This token is read-only.",
    });
    expect(h.requireEditAccess).not.toHaveBeenCalled();
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("refuses a workspace outside the token's restriction and a guest over MCP", async () => {
    expect(await createTask(actor({ workspaceId: "ws-2" }), base)).toEqual({
      error: "Workspace not found",
    });
    h.memberships = { "ws-1": { role: "GUEST", status: "ACTIVE" } };
    expect(await createTask(actor(), base)).toEqual({
      error: "Workspace not found",
    });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("needs Edit access", async () => {
    h.requireEditAccess.mockResolvedValue({ error: "Forbidden" });
    expect(await createTask(actor(), base)).toEqual({ error: "Forbidden" });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("validates title and days like the web", async () => {
    expect(await createTask(actor(), { ...base, title: "   " })).toEqual({
      error: "Task title is required",
    });
    expect(
      await createTask(actor(), { ...base, dueDateEnd: "2026-02-30" })
    ).toEqual({ error: "Invalid due date" });
  });

  it.each([
    ["MCP", () => actor()],
    ["web", () => web()],
  ])(
    "refuses assignees who are not active members who can see the project (%s)",
    async (_name, who) => {
      // u2 is a member who can see the project; u8 is not a member at all.
      h.selectQueue.push([{ userId: "u2", name: "Eli", email: "e@x.io" }]);
      const res = await createTask(who(), {
        ...base,
        assigneeIds: ["u2", "u8"],
      });
      expect(res).toEqual({ error: "User cannot access this task" });
      expect(h.requireTaskCapacity).not.toHaveBeenCalled();
      expect(h.txInserts).toHaveLength(0);
      expect(h.createNotifications).not.toHaveBeenCalled();

      // A member who cannot see the project is refused too.
      h.canSee = new Set(["u1"]);
      h.selectQueue.push([{ userId: "u2", name: "Eli", email: "e@x.io" }]);
      expect(await createTask(who(), { ...base, assigneeIds: ["u2"] })).toEqual(
        { error: "User cannot access this task" }
      );
      expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    }
  );

  it("the web accepts valid assignees", async () => {
    h.selectQueue.push([{ userId: "u2", name: "Eli", email: "e@x.io" }]);
    const res = await createTask(web(), { ...base, assigneeIds: ["u2"] });
    expect(res).toHaveProperty("taskId");
    expect(h.createNotifications.mock.calls[0][0].triggerType).toBe(
      "task_assigned"
    );
  });

  it("notifies assignees, the project (minus assignees) and new mentions", async () => {
    h.selectQueue.push([{ userId: "u2", name: "Eli", email: "e@x.io" }]);
    const description = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "mention", attrs: { id: "u3", label: "Mo" } }],
        },
      ],
    };
    await createTask(actor(), { ...base, assigneeIds: ["u2"], description });
    const byTrigger = Object.fromEntries(
      h.createNotifications.mock.calls.map(([c]) => [c.triggerType, c])
    );
    expect(byTrigger.task_assigned.recipientIds).toEqual(["u2"]);
    // u2 is an assignee so is left out of task_created.
    expect(byTrigger.task_created.recipientIds).toEqual(["u1", "u9"]);
    expect(byTrigger.mention_description.recipientIds).toEqual(["u3"]);
    expect(byTrigger.task_assigned.title).toBe(
      'Dana assigned you to "New task"'
    );
  });

  it("MCP: a status must belong to the target list", async () => {
    h.selectQueue.push([]);
    expect(
      await createTask(actor(), { ...base, listId: "l1", statusId: "other" })
    ).toEqual({ error: "Status not found" });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    const q = render(h.wheres[0]);
    expect(q.sql).toContain('"list_status"."list_id" = $');
    expect(q.params).toContain("l1");
  });

  it("web: a status from another project is refused, one from the same project is accepted", async () => {
    h.selectQueue.push([]);
    expect(
      await createTask(web(), { ...base, listId: "l1", statusId: "foreign" })
    ).toEqual({ error: "Status not found" });
    expect(h.txInserts).toHaveLength(0);
    // Checked against the project, not the list (Sprint view mixes lists).
    const q = render(h.wheres[0]);
    expect(q.sql).toContain('"list"."space_id" = $');
    expect(q.params).toEqual(expect.arrayContaining(["foreign", "sp-1"]));

    h.selectQueue.push([{ id: "s-b" }], [{ id: "l1" }]);
    const ok = await createTask(web(), {
      ...base,
      listId: "l1",
      statusId: "s-b",
    });
    expect(ok).toHaveProperty("taskId");
    expect(h.txInserts[0].values).toMatchObject({ statusId: "s-b" });
  });

  it("web: a listless task (Sprint view) still checks the status against the project", async () => {
    h.selectQueue.push([]);
    expect(await createTask(web(), { ...base, statusId: "foreign" })).toEqual({
      error: "Status not found",
    });
    h.selectQueue.push([{ id: "s-b" }]);
    expect(
      await createTask(web(), { ...base, statusId: "s-b" })
    ).toHaveProperty("taskId");
  });

  it("defaults the status to the list's first open status", async () => {
    h.selectQueue.push([{ id: "l1" }], [{ id: "open1" }]);
    await createTask(actor(), { ...base, listId: "l1" });
    expect(h.txInserts[0].values).toMatchObject({
      listId: "l1",
      statusId: "open1",
    });
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: expect.any(String) }
    );
  });
});

describe("createSubtask", () => {
  const parent = (over: Record<string, unknown> = {}) => [
    {
      id: "p1",
      listId: null,
      spaceId: "sp-1",
      workspaceId: "ws-1",
      parentTaskId: null,
      ...over,
    },
  ];

  it("checks the limit first and passes its error through", async () => {
    h.selectQueue.push(parent());
    h.requireTaskCapacity.mockResolvedValue(LIMIT_ERROR);
    expect(
      await createSubtask(web(), { parentTaskId: "p1", title: "Sub" })
    ).toEqual(LIMIT_ERROR);
    expect(h.txInserts).toHaveLength(0);
  });

  it("applies the token's restriction through the task context (MCP)", async () => {
    h.selectQueue.push(parent());
    h.resolveTaskContext.mockResolvedValue(null);
    expect(
      await createSubtask(actor(), { parentTaskId: "p1", title: "Sub" })
    ).toEqual({ error: "Parent task not found" });
    expect(h.resolveTaskContext).toHaveBeenCalledWith("p1", expect.anything());
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("refuses a parent in another workspace than the caller claims", async () => {
    h.selectQueue.push(parent({ workspaceId: "ws-9" }));
    expect(
      await createSubtask(web(), {
        parentTaskId: "p1",
        workspaceId: "ws-1",
        title: "Sub",
      })
    ).toEqual({ error: "Parent task not found" });
  });

  it("refuses a subtask of a subtask", async () => {
    h.selectQueue.push(parent({ parentTaskId: "root" }));
    expect(
      await createSubtask(web(), { parentTaskId: "p1", title: "Sub" })
    ).toEqual({ error: "Cannot nest subtasks more than one level" });
  });

  it("stores description, priority, dates and assignees, and notifies", async () => {
    h.selectQueue.push(parent(), [
      { userId: "u2", name: "Eli", email: "e@x.io" },
    ]);
    const description = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "mention", attrs: { id: "u3", label: "Mo" } }],
        },
      ],
    };
    const res = await createSubtask(actor(), {
      parentTaskId: "p1",
      title: "Sub",
      description,
      priority: "HIGH",
      dueDateEnd: "2026-11-05",
      assigneeIds: ["u2"],
    });
    expect(res).toHaveProperty("taskId");
    expect(h.txInserts[0].values).toMatchObject({
      parentTaskId: "p1",
      priority: "HIGH",
      dueDateEnd: "2026-11-05",
      description,
    });
    expect(h.txInserts.length).toBeGreaterThan(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      expect.any(String),
      "u1",
      "subtask_created",
      { title: "Sub", parentTaskId: "p1", source: "mcp" }
    );
    const triggers = h.createNotifications.mock.calls.map(
      ([c]) => c.triggerType
    );
    expect(triggers).toEqual(["task_assigned", "mention_description"]);
  });

  it("refuses an assignee who cannot see the parent's project, on the web too", async () => {
    h.selectQueue.push(parent(), []);
    expect(
      await createSubtask(web(), {
        parentTaskId: "p1",
        title: "Sub",
        assigneeIds: ["u8"],
      })
    ).toEqual({ error: "User cannot access this task" });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("the web call keeps its old insert: no description, priority NONE", async () => {
    h.selectQueue.push(parent());
    await createSubtask(web(), { parentTaskId: "p1", title: "Sub" });
    const values = h.txInserts[0].values as Record<string, unknown>;
    expect(values).not.toHaveProperty("description");
    expect(values.priority).toBe("NONE");
    expect(h.createNotifications).not.toHaveBeenCalled();
    expect(h.writeActivityLog.mock.calls[0][3]).toEqual({
      title: "Sub",
      parentTaskId: "p1",
    });
  });
});

describe("updateTask", () => {
  const existing = (over: Record<string, unknown> = {}) => [
    {
      title: "Old",
      priority: "NONE",
      description: null,
      dueDateEnd: null,
      ...over,
    },
  ];
  const doc = (...ids: string[]) => ({
    type: "doc",
    content: ids.map((id) => ({
      type: "paragraph",
      content: [{ type: "mention", attrs: { id, label: id } }],
    })),
  });

  it("is refused for a read-only token", async () => {
    expect(
      await updateTask(actor({ scope: "read" }), "t1", { title: "x" })
    ).toEqual({
      error: "This token is read-only.",
    });
    expect(h.resolveTaskContext).not.toHaveBeenCalled();
  });

  it("resolves the task for the actor and needs Edit", async () => {
    const a = actor({ workspaceId: "ws-2" });
    h.resolveTaskContext.mockResolvedValue(null);
    expect(await updateTask(a, "t1", { title: "x" })).toEqual({
      error: "Task not found",
    });
    expect(h.resolveTaskContext).toHaveBeenCalledWith("t1", a);

    h.resolveTaskContext.mockResolvedValue({
      taskId: "t1",
      workspaceId: "ws-1",
      spaceId: "sp-1",
      listId: "l1",
      statusId: null,
      title: "T",
    });
    h.requireEditAccess.mockResolvedValue({ error: "Forbidden" });
    expect(await updateTask(actor(), "t1", { title: "x" })).toEqual({
      error: "Forbidden",
    });
  });

  it("rejects invalid days", async () => {
    expect(await updateTask(actor(), "t1", { dueDateEnd: "tomorrow" })).toEqual(
      {
        error: "Invalid due date",
      }
    );
  });

  it("notifies only NEWLY mentioned users", async () => {
    h.selectQueue.push(existing({ description: doc("u2") }), []);
    await updateTask(actor(), "t1", { description: doc("u2", "u3") });
    const mention = h.createNotifications.mock.calls
      .map(([c]) => c)
      .find((c) => c.triggerType === "mention_description");
    expect(mention.recipientIds).toEqual(["u3"]);
  });

  it("deletes inline images the new description no longer links, files first", async () => {
    h.selectQueue.push(existing(), [
      { id: "gone", fileUrl: "attachments/ws-1/t1/gone/a.png" },
    ]);
    const kept = {
      type: "doc",
      content: [
        { type: "noteImage", attrs: { attachmentId: "kept", fileKey: "k" } },
      ],
    };
    await updateTask(actor(), "t1", { description: kept });
    expect(h.storageDelete).toHaveBeenCalledWith(
      "attachments/ws-1/t1/gone/a.png"
    );
    const { db } = await import("@/lib/db");
    expect(db.delete).toHaveBeenCalledTimes(1);
    // The sweep only looks at inline, comment-less rows other than the kept ids.
    const where = render(h.wheres[1]);
    expect(where.sql).toContain('"is_inline"');
    expect(where.sql).toContain('"comment_id" is null');
    expect(where.sql).toContain("not in");
    expect(where.params).toContain("kept");
  });

  describe("a failed storage delete on a dropped inline image", () => {
    const kept = {
      type: "doc",
      content: [
        { type: "noteImage", attrs: { attachmentId: "kept", fileKey: "k" } },
      ],
    };

    it("keeps that row; the update still succeeds and logs", async () => {
      h.selectQueue.push(existing(), [
        { id: "bad", fileUrl: "attachments/ws-1/t1/bad/a.png" },
        { id: "ok", fileUrl: "attachments/ws-1/t1/ok/b.png" },
      ]);
      h.storageDelete.mockImplementation(async (key: string) => {
        if (key.includes("/bad/")) {
          throw new Error("storage down");
        }
      });
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const res = await updateTask(actor(), "t1", {
        description: kept,
        title: "Renamed",
      });

      expect(res).not.toHaveProperty("error");
      expect(errorSpy).toHaveBeenCalled();
      expect(h.deleteWheres).toHaveLength(1);
      const where = render(h.deleteWheres[0]);
      expect(where.params).toContain("ok");
      expect(where.params).not.toContain("bad");
      expect(h.writeActivityLog).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("deletes no row when every storage delete fails", async () => {
      h.selectQueue.push(existing(), [
        { id: "bad", fileUrl: "attachments/ws-1/t1/bad/a.png" },
      ]);
      h.storageDelete.mockRejectedValue(new Error("storage down"));
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      await updateTask(actor(), "t1", { description: kept });

      expect(db.delete).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("a failing row delete after the update is logged; the activity logs still run", async () => {
      h.selectQueue.push(existing(), [
        { id: "gone", fileUrl: "attachments/ws-1/t1/gone/a.png" },
      ]);
      vi.mocked(db.delete).mockImplementationOnce(() => {
        throw new Error("db down");
      });
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const res = await updateTask(actor(), "t1", {
        description: kept,
        title: "Renamed",
      });

      expect(res).not.toHaveProperty("error");
      expect(errorSpy).toHaveBeenCalled();
      expect(h.writeActivityLog).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("treats an already-missing object as removed", async () => {
      h.selectQueue.push(existing(), [
        { id: "gone", fileUrl: "attachments/ws-1/t1/gone/a.png" },
      ]);
      h.storageDelete.mockRejectedValue(
        Object.assign(new Error("nf"), { code: "NotFound" })
      );

      await updateTask(actor(), "t1", { description: kept });

      expect(render(h.deleteWheres[0]).params).toContain("gone");
    });
  });

  it("logs the activity with the source for MCP only", async () => {
    h.selectQueue.push(existing());
    await updateTask(actor(), "t1", { title: "New", priority: "HIGH" });
    const calls = h.writeActivityLog.mock.calls;
    expect(calls.map((c) => [c[2], c[3]])).toEqual([
      ["title_changed", { from: "Old", to: "New", source: "mcp" }],
      ["priority_changed", { from: "NONE", to: "HIGH", source: "mcp" }],
    ]);

    h.writeActivityLog.mockClear();
    h.selectQueue.push(existing());
    await updateTask(web(), "t1", { title: "New" });
    expect(h.writeActivityLog.mock.calls[0][3]).toEqual({
      from: "Old",
      to: "New",
    });
  });

  it("notifies watchers of a changed due date", async () => {
    h.selectQueue.push(existing(), [{ userId: "u2" }]);
    await updateTask(actor(), "t1", { dueDateEnd: "2026-11-05" });
    const sent = h.createNotifications.mock.calls[0][0];
    expect(sent.triggerType).toBe("task_due_date_changed");
    expect(sent.recipientIds).toEqual(["u2"]);
  });
});

describe("agent access cap", () => {
  const agentActor = (
    grants: Record<string, "view" | "edit" | "full_access">
  ) =>
    actor({
      agent: {
        id: "ag-1",
        name: "Bot",
        image: null,
        workspaceId: "ws-1",
        grants,
      },
    });

  // The permissions mock stubs hasPermissionLevel; the cap needs the real one.
  beforeEach(async () => {
    const actual =
      await vi.importActual<typeof import("@/lib/permissions")>(
        "@/lib/permissions"
      );
    vi.mocked(hasPermissionLevel).mockImplementation(actual.hasPermissionLevel);
  });
  afterEach(() => {
    vi.mocked(hasPermissionLevel).mockReset();
  });

  it("setTaskStatus by an agent with a view grant is refused although the owner is Admin", async () => {
    // The owner passes the edit check (Admin); only the grant says view.
    h.requireEditAccess.mockResolvedValue(null);

    const res = await setTaskStatus(
      agentActor({ "sp-1": "view" }),
      "t1",
      "s2",
      {
        sameListOnly: true,
      }
    );

    expect(res).toEqual({ error: "Forbidden" });
    expect(db.update).not.toHaveBeenCalled();
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("setTaskStatus by an agent with an edit grant gets past the permission check", async () => {
    h.requireEditAccess.mockResolvedValue(null);

    const res = await setTaskStatus(
      agentActor({ "sp-1": "edit" }),
      "t1",
      "s2",
      {
        sameListOnly: true,
      }
    );

    // No status row is queued, so it stops at the status lookup.
    expect(res).toEqual({ error: "Status not found" });
    expect(h.requireEditAccess).toHaveBeenCalledWith("u1", "ws-1", "sp-1");
  });

  // The owner can see sp-1 and sp-2; the agent is granted only sp-2.
  it("searchTasks only searches the owner's projects that the agent is granted", async () => {
    vi.mocked(getAccessibleSpaceIds).mockResolvedValueOnce(["sp-1", "sp-2"]);
    h.selectQueue.push([]);

    await searchTasks(agentActor({ "sp-2": "view" }), {
      workspaceId: "ws-1",
      query: "hello",
    });

    const params = render(h.wheres[0]).params;
    expect(params).toContain("sp-2");
    expect(params).not.toContain("sp-1");
  });

  it("listMyTasks only lists tasks from the owner's projects that the agent is granted", async () => {
    vi.mocked(getAccessibleSpaceIds).mockResolvedValueOnce(["sp-1", "sp-2"]);
    h.selectQueue.push(
      [{ workspaceId: "ws-1", role: "MEMBER" }],
      [{ taskId: "t1" }],
      [],
      []
    );

    await listMyTasks(agentActor({ "sp-2": "view" }), {});

    const params = render(h.wheres[2]).params;
    expect(params).toContain("sp-2");
    expect(params).not.toContain("sp-1");
  });
});

describe("agent authorship", () => {
  const agentActor = () =>
    actor({
      agent: {
        id: "ag-1",
        name: "Release Bot",
        image: null,
        workspaceId: "ws-1",
        grants: { "sp-1": "full_access" },
      },
    });

  // The cap needs the real level ladder and a readable owner level.
  beforeEach(async () => {
    const actual =
      await vi.importActual<typeof import("@/lib/permissions")>(
        "@/lib/permissions"
      );
    vi.mocked(hasPermissionLevel).mockImplementation(actual.hasPermissionLevel);
    vi.mocked(getSpacePermission).mockResolvedValue("full_access");
  });
  afterEach(() => {
    vi.mocked(hasPermissionLevel).mockReset();
    vi.mocked(getSpacePermission).mockReset();
  });

  it("createTask by an agent stores reporterAgentId and stamps task_created", async () => {
    const res = await createTask(agentActor(), base);
    expect(res).toHaveProperty("taskId");
    expect(h.txInserts[0].values).toMatchObject({
      reporterId: "u1",
      reporterAgentId: "ag-1",
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      expect.any(String),
      "u1",
      "task_created",
      { title: "New task", source: "mcp", agentId: "ag-1" }
    );
    const created = h.createNotifications.mock.calls
      .map(([c]) => c)
      .find((c) => c.triggerType === "task_created");
    expect(created.actorAgentId).toBe("ag-1");
    expect(created.title).toBe('Release Bot (agent) created "New task"');
  });

  it("createTask by a person leaves reporterAgentId empty", async () => {
    await createTask(actor(), base);
    const values = h.txInserts[0].values as { reporterAgentId?: string };
    expect(values.reporterAgentId ?? null).toBeNull();
    for (const [c] of h.createNotifications.mock.calls) {
      expect(c.actorAgentId).toBeUndefined();
    }
  });

  it("createSubtask by an agent stores reporterAgentId and stamps subtask_created", async () => {
    h.selectQueue.push([
      {
        id: "p1",
        listId: null,
        spaceId: "sp-1",
        workspaceId: "ws-1",
        parentTaskId: null,
      },
    ]);
    await createSubtask(agentActor(), { parentTaskId: "p1", title: "Sub" });
    expect(h.txInserts[0].values).toMatchObject({ reporterAgentId: "ag-1" });
    expect(h.writeActivityLog.mock.calls[0][3]).toMatchObject({
      agentId: "ag-1",
    });
  });

  it("assignTask by an agent notifies with actorAgentId", async () => {
    h.selectQueue.push([{ name: "Eli", email: "e@x.io" }]);
    const res = await assignTask(agentActor(), "t1", {
      userId: "u2",
      returnAssignees: false,
    });
    expect(res).toMatchObject({ ok: true });
    const sent = h.createNotifications.mock.calls[0][0];
    expect(sent.actorId).toBe("u1");
    expect(sent.actorAgentId).toBe("ag-1");
    expect(sent.title).toBe('Release Bot (agent) assigned you to "Task"');
    expect(h.writeActivityLog.mock.calls[0][3]).toMatchObject({
      agentId: "ag-1",
    });
  });

  it("assignTask by an agent to its owner still notifies the owner", async () => {
    h.selectQueue.push([{ name: "Dana", email: "d@x.io" }]);
    await assignTask(agentActor(), "t1", {
      userId: "u1",
      returnAssignees: false,
    });
    const sent = h.createNotifications.mock.calls[0][0];
    expect(sent).toMatchObject({
      triggerType: "task_assigned",
      actorId: "u1",
      actorAgentId: "ag-1",
      recipientIds: ["u1"],
    });
  });

  it("assignTask by a person to themselves sends no notification", async () => {
    h.selectQueue.push([{ name: "Dana", email: "d@x.io" }]);
    await assignTask(actor(), "t1", { userId: "u1", returnAssignees: false });
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("createTask by an agent keeps the owner among the assignees to notify", async () => {
    h.selectQueue.push([{ userId: "u1", name: "Dana", email: "d@x.io" }]);
    await createTask(agentActor(), { ...base, assigneeIds: ["u1"] });
    const created = h.createNotifications.mock.calls
      .map(([c]) => c)
      .find((c) => c.triggerType === "task_assigned");
    expect(created.recipientIds).toEqual(["u1"]);
    expect(created.actorAgentId).toBe("ag-1");
  });

  it("createSubtask by an agent keeps the owner among the assignees to notify", async () => {
    h.selectQueue.push(
      [
        {
          id: "p1",
          listId: null,
          spaceId: "sp-1",
          workspaceId: "ws-1",
          parentTaskId: null,
        },
      ],
      [{ userId: "u1", name: "Dana", email: "d@x.io" }]
    );
    await createSubtask(agentActor(), {
      parentTaskId: "p1",
      title: "Sub",
      assigneeIds: ["u1"],
    });
    const created = h.createNotifications.mock.calls
      .map(([c]) => c)
      .find((c) => c.triggerType === "task_assigned");
    expect(created.recipientIds).toEqual(["u1"]);
  });

  it("createTask by a person who assigns themselves sends no task_assigned", async () => {
    h.selectQueue.push([{ userId: "u1", name: "Dana", email: "d@x.io" }]);
    await createTask(actor(), { ...base, assigneeIds: ["u1"] });
    expect(
      h.createNotifications.mock.calls.some(
        ([c]) => c.triggerType === "task_assigned"
      )
    ).toBe(false);
  });

  it("updateTask by an agent stamps every activity row and notification", async () => {
    h.selectQueue.push(
      [{ title: "Old", priority: "NONE", description: null, dueDateEnd: null }],
      [{ userId: "u2" }]
    );
    await updateTask(agentActor(), "t1", {
      title: "New",
      priority: "HIGH",
      dueDateEnd: "2026-11-05",
    });
    const metas = h.writeActivityLog.mock.calls.map((c) => c[3]);
    expect(metas).toHaveLength(2);
    for (const meta of metas) {
      expect(meta).toMatchObject({ source: "mcp", agentId: "ag-1" });
    }
    const sent = h.createNotifications.mock.calls[0][0];
    expect(sent.triggerType).toBe("task_due_date_changed");
    expect(sent.actorAgentId).toBe("ag-1");
  });

  it("setTaskStatus by an agent stamps status_changed", async () => {
    h.selectQueue.push(
      [{ id: "s2", name: "Done", type: "CLOSED" }],
      [{ name: "Todo" }],
      [{ userId: "w1" }]
    );
    const updateChain: Record<string, unknown> = {};
    for (const m of ["set", "where"]) {
      updateChain[m] = () => updateChain;
    }
    updateChain.returning = () => Promise.resolve([{ id: "t1" }]);
    vi.mocked(db.update).mockReturnValueOnce(updateChain as never);

    const res = await setTaskStatus(agentActor(), "t1", "s2", {
      sameListOnly: true,
    });

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "status_changed",
      expect.objectContaining({ source: "mcp", agentId: "ag-1" })
    );
    const sent = h.createNotifications.mock.calls[0][0];
    expect(sent.actorAgentId).toBe("ag-1");
    expect(sent.title).toBe('Release Bot (agent) completed "Task"');
  });
});

describe("closing a task ends the closing agent's work", () => {
  const sessionActor = () =>
    actor({
      session: {
        id: "se-1",
        name: "Claude Code laptop · 3fa2",
        label: null,
        parentAgentId: null,
        hasWritten: true,
      },
    });
  // A write chain whose `.returning()` yields the given rows.
  const returning = (rows: unknown[]) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["set", "where"]) {
      chain[m] = () => chain;
    }
    chain.returning = () => Promise.resolve(rows);
    return chain as never;
  };
  const updatedTables = () =>
    vi.mocked(db.update).mock.calls.map(([table]) => table);

  it("a session moving a task to a CLOSED status ends its work", async () => {
    h.selectQueue.push(
      [{ id: "s2", name: "Done", type: "CLOSED" }],
      [{ name: "Todo" }],
      []
    );
    vi.mocked(db.update)
      .mockReturnValueOnce(returning([{ id: "t1" }]))
      .mockReturnValueOnce(returning([{ id: "row1", workspaceId: "ws-1" }]));

    const res = await setTaskStatus(sessionActor(), "t1", "s2", {
      sameListOnly: true,
    });

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(updatedTables()).toEqual([task, taskAgentAssignee]);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "agent_work_stopped",
      { source: "mcp", agentId: "se-1", reason: "completed" }
    );
  });

  it("a session closing an already-closed task (changed: false) clears its claim", async () => {
    // The task already sits in this CLOSED status, so no status_changed row,
    // no watcher query: only the claim is cleared.
    h.selectQueue.push([{ id: "s1", name: "Done", type: "CLOSED" }]);
    vi.mocked(db.update)
      .mockReturnValueOnce(returning([{ id: "t1" }]))
      .mockReturnValueOnce(returning([{ id: "row1", workspaceId: "ws-1" }]));

    const res = await setTaskStatus(sessionActor(), "t1", "s1", {
      sameListOnly: true,
    });

    expect(res).toMatchObject({ ok: true, changed: false });
    expect(updatedTables()).toEqual([task, taskAgentAssignee]);
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "agent_work_stopped",
      { source: "mcp", agentId: "se-1", reason: "completed" }
    );
  });

  it("a failing close hook is logged and the task still refreshes", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    h.selectQueue.push(
      [{ id: "s2", name: "Done", type: "CLOSED" }],
      [{ name: "Todo" }],
      []
    );
    vi.mocked(db.update)
      .mockReturnValueOnce(returning([{ id: "t1" }]))
      .mockImplementationOnce((() => {
        throw new Error("db down");
      }) as never);

    const res = await setTaskStatus(sessionActor(), "t1", "s2", {
      sameListOnly: true,
    });

    // The status is committed, so the call succeeds and clients are told.
    expect(res).toMatchObject({ ok: true, changed: true });
    expect(log).toHaveBeenCalledWith(
      "[agent-work] close hook failed",
      expect.any(Error)
    );
    expect(h.refreshWorkspace).toHaveBeenCalled();
    log.mockRestore();
  });

  it("a session moving a task to an open status keeps its work", async () => {
    h.selectQueue.push(
      [{ id: "s2", name: "Review", type: "ACTIVE" }],
      [{ name: "Todo" }],
      []
    );
    vi.mocked(db.update).mockReturnValueOnce(returning([{ id: "t1" }]));

    await setTaskStatus(sessionActor(), "t1", "s2", { sameListOnly: true });

    expect(updatedTables()).toEqual([task]);
    expect(h.writeActivityLog).not.toHaveBeenCalledWith(
      "t1",
      "u1",
      "agent_work_stopped",
      expect.anything()
    );
  });

  it("a web actor closing a task makes no task_agent_assignee write", async () => {
    h.selectQueue.push(
      [{ id: "s2", name: "Done", type: "CLOSED" }],
      [{ name: "Todo" }],
      []
    );
    vi.mocked(db.update).mockReturnValueOnce(returning([{ id: "t1" }]));

    const res = await setTaskStatus(web(), "t1", "s2", { sameListOnly: false });

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(updatedTables()).toEqual([task]);
    for (const call of [
      ...vi.mocked(db.insert).mock.calls,
      ...vi.mocked(db.delete).mock.calls,
    ]) {
      expect(call[0]).not.toBe(taskAgentAssignee);
    }
  });
});

describe("agent self-assignment on create", () => {
  const sessionActor = () =>
    actor({
      session: {
        id: "se-1",
        name: "Claude Code laptop · 3fa2",
        label: null,
        parentAgentId: null,
        hasWritten: true,
      },
    });
  const namedAgent = () =>
    actor({
      agent: {
        id: "ag-1",
        name: "Release Bot",
        image: null,
        workspaceId: "ws-1",
        grants: { "sp-1": "full_access" },
      },
    });
  const parentRow = () => [
    {
      id: "p1",
      listId: null,
      spaceId: "sp-1",
      workspaceId: "ws-1",
      parentTaskId: null,
    },
  ];
  const assignInserts = () =>
    h.txInserts.filter((i) => i.table === taskAgentAssignee);

  // The cap needs the real level ladder and a readable owner level.
  beforeEach(async () => {
    const actual =
      await vi.importActual<typeof import("@/lib/permissions")>(
        "@/lib/permissions"
      );
    vi.mocked(hasPermissionLevel).mockImplementation(actual.hasPermissionLevel);
    vi.mocked(getSpacePermission).mockResolvedValue("full_access");
  });
  afterEach(() => {
    vi.mocked(hasPermissionLevel).mockReset();
    vi.mocked(getSpacePermission).mockReset();
  });

  it("createTask by a session assigns the task to it in the same transaction", async () => {
    const res = await createTask(sessionActor(), base);
    expect(res).toHaveProperty("taskId");
    const inserts = assignInserts();
    expect(inserts).toHaveLength(1);
    expect(inserts[0].values).toMatchObject({
      taskId: (res as { taskId: string }).taskId,
      agentId: "se-1",
      workspaceId: "ws-1",
      assignedByUserId: "u1",
    });
    expect(typeof (inserts[0].values as { id: unknown }).id).toBe("string");
    // After the task row, inside the transaction, never on the plain client.
    expect(h.txInserts[0].values).toMatchObject({ reporterAgentId: "se-1" });
    expect(h.txInserts.indexOf(inserts[0])).toBeGreaterThan(0);
    expect(h.inserts).toHaveLength(0);
  });

  it("createTask by a named agent assigns the agent", async () => {
    await createTask(namedAgent(), base);
    expect(assignInserts()[0].values).toMatchObject({ agentId: "ag-1" });
  });

  it("assignSelf false skips it", async () => {
    await createTask(sessionActor(), { ...base, assignSelf: false });
    expect(assignInserts()).toHaveLength(0);
    await createSubtask(sessionActor(), {
      parentTaskId: "p1",
      title: "Sub",
      assignSelf: false,
    });
    expect(assignInserts()).toHaveLength(0);
  });

  it("createSubtask by a named agent assigns the agent", async () => {
    h.selectQueue.push(parentRow());
    const res = await createSubtask(namedAgent(), {
      parentTaskId: "p1",
      title: "Sub",
    });
    expect(res).toHaveProperty("taskId");
    expect(assignInserts()).toHaveLength(1);
    expect(assignInserts()[0].values).toMatchObject({
      agentId: "ag-1",
      workspaceId: "ws-1",
      assignedByUserId: "u1",
    });
  });

  it("createSubtask by a session assigns the session", async () => {
    h.selectQueue.push(parentRow());
    await createSubtask(sessionActor(), { parentTaskId: "p1", title: "Sub" });
    expect(assignInserts()[0].values).toMatchObject({ agentId: "se-1" });
  });

  it("a web createTask records no agent assignee write", async () => {
    await createTask(web(), base);
    expect(assignInserts()).toHaveLength(0);
    expect(h.inserts).toHaveLength(0);
  });

  it("a personal token without a session records no agent assignee write", async () => {
    await createTask(actor(), base);
    h.selectQueue.push(parentRow());
    await createSubtask(actor(), { parentTaskId: "p1", title: "Sub" });
    expect(assignInserts()).toHaveLength(0);
  });

  it("a rejected create writes no assignment", async () => {
    h.requireTaskCapacity.mockResolvedValue(LIMIT_ERROR);
    await createTask(sessionActor(), base);
    expect(assignInserts()).toHaveLength(0);
  });

  it("refreshes the agents page when it assigned, and only then", async () => {
    await createTask(sessionActor(), base);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/agents"],
      { taskId: expect.any(String) }
    );
    h.refreshWorkspace.mockClear();
    await createTask(web(), base);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
    await createTask(sessionActor(), { ...base, assignSelf: false });
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a subtask refresh adds the agents page next to the list page", async () => {
    h.selectQueue.push([{ ...parentRow()[0], listId: "l1" }]);
    h.selectQueue.push([{ id: "s-open" }]);
    await createSubtask(sessionActor(), { parentTaskId: "p1", title: "Sub" });
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", [
      "/ws-1/sp-1/list/l1",
      "/ws-1/agents",
    ]);
  });

  it("a session's repeated create does not self-assign", async () => {
    // Found before the transaction: no gate, no insert, no assignment.
    h.selectQueue.push(
      [{ id: "l1" }],
      [{ id: "s-todo" }],
      [{ id: "t-old", isArchived: false, parentTaskId: null }]
    );
    const outside = await createTask(sessionActor(), {
      ...base,
      listId: "l1",
      externalRef: "R-1",
    });
    expect(outside).toEqual({ taskId: "t-old", created: false });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    expect(assignInserts()).toHaveLength(0);

    // Found inside the transaction: the throw comes before the insert, so no
    // assignment is written and the reservation rolls back. The empty entry
    // before it is the template lookup.
    h.selectQueue.push(
      [{ id: "l1" }],
      [{ id: "s-todo" }],
      [],
      [],
      [{ id: "t-old", isArchived: false, parentTaskId: null }]
    );
    const inside = await createTask(sessionActor(), {
      ...base,
      listId: "l1",
      externalRef: "R-1",
    });
    expect(inside).toEqual({ taskId: "t-old", created: false });
    expect(h.requireTaskCapacity).toHaveBeenCalledTimes(1);
    expect(h.txInserts).toHaveLength(0);
    expect(assignInserts()).toHaveLength(0);
    // The agents page is not refreshed for work that did not happen.
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a session's repeated subtask create does not self-assign", async () => {
    h.selectQueue.push(
      [{ ...parentRow()[0], listId: "l1" }],
      [{ id: "s-todo" }],
      [],
      // The template lookup.
      [],
      [{ id: "t-old", isArchived: false, parentTaskId: "p1" }]
    );
    const res = await createSubtask(sessionActor(), {
      parentTaskId: "p1",
      title: "Sub",
      externalRef: "R-1",
    });
    expect(res).toEqual({ taskId: "t-old", created: false });
    expect(assignInserts()).toHaveLength(0);
    expect(h.txInserts).toHaveLength(0);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a new task with a ref still self-assigns in the transaction", async () => {
    h.selectQueue.push([{ id: "l1" }], [{ id: "s-todo" }], [], []);
    const res = await createTask(sessionActor(), {
      ...base,
      listId: "l1",
      externalRef: "R-1",
    });
    expect(res).toEqual({ taskId: expect.any(String), created: true });
    expect(assignInserts()).toHaveLength(1);
  });
});

describe("mention and attachment lookups", () => {
  it("only active members who can see the project are returned", async () => {
    // Three ids asked for; the database knows two active members.
    h.selectQueue.push([
      { userId: "u2", name: "Eli", email: "e@x.io" },
      { userId: "u5", name: "Outsider", email: "o@x.io" },
    ]);
    h.canSee = new Set(["u2"]);
    const found = await resolveProjectUsers("ws-1", "sp-1", ["u2", "u5", "u8"]);
    expect([...found.keys()]).toEqual(["u2"]);
    expect(found.get("u2")).toEqual({ id: "u2", name: "Eli" });
  });

  it("falls back to the email when a member has no name", async () => {
    h.selectQueue.push([{ userId: "u2", name: "", email: "e@x.io" }]);
    const found = await resolveProjectUsers("ws-1", "sp-1", ["u2"]);
    expect(found.get("u2")?.name).toBe("e@x.io");
  });

  it("asks for nothing when there is nothing to look up", async () => {
    expect((await resolveProjectUsers("ws-1", "sp-1", [])).size).toBe(0);
    expect(h.selectQueue).toHaveLength(0);
  });

  it("task mention targets use the task's real project and the actor", async () => {
    h.selectQueue.push([{ userId: "u2", name: "Eli", email: "e@x.io" }]);
    const a = actor();
    const found = await resolveTaskMentionTargets(a, "t1", ["u2"]);
    expect(h.resolveTaskContext).toHaveBeenCalledWith("t1", a);
    expect([...found.keys()]).toEqual(["u2"]);

    h.resolveTaskContext.mockResolvedValue(null);
    expect((await resolveTaskMentionTargets(a, "t1", ["u2"])).size).toBe(0);
  });

  it("description attachments are limited to inline, comment-less rows of that task", async () => {
    h.selectQueue.push([
      {
        id: "a1",
        fileKey: "attachments/ws-1/t1/a1/x.png",
        fileName: "x.png",
        mimeType: "image/png",
        size: 5,
      },
    ]);
    const found = await listDescriptionAttachments(actor(), "t1", ["a1", "zz"]);
    expect([...found.keys()]).toEqual(["a1"]);
    const where = render(h.wheres[0]);
    expect(where.sql).toContain('"task_attachment"."task_id" = $');
    expect(where.sql).toContain('"is_inline" = $');
    expect(where.sql).toContain('"comment_id" is null');
    expect(where.params).toEqual(expect.arrayContaining(["t1", "a1", "zz"]));
  });

  it("returns nothing when the task cannot be used", async () => {
    h.resolveTaskContext.mockResolvedValue(null);
    expect((await listDescriptionAttachments(actor(), "t1", ["a1"])).size).toBe(
      0
    );
    expect(h.selectQueue).toHaveLength(0);
  });
});

describe("paging", () => {
  const taskRow = (id: string, due: string | null) => ({
    id,
    title: id,
    seqNumber: 1,
    priority: "NONE",
    dueDateStart: null,
    dueDateEnd: due,
    statusId: "s",
    statusName: "Open",
    statusColor: "#fff",
    statusType: "OPEN",
    listId: "l1",
    listName: "L",
    spaceId: "sp-1",
    spaceName: "S",
    spaceColor: null,
    spaceLogoEmoji: null,
    workspaceId: "ws-1",
    workspaceName: "W",
  });

  async function arrangeMyTasks(rows: unknown[]) {
    const { getAccessibleSpaceIds } = await import("@/lib/permissions");
    vi.mocked(getAccessibleSpaceIds).mockResolvedValue(["sp-1"]);
    h.selectQueue.push(
      [{ workspaceId: "ws-1", role: "MEMBER" }],
      [{ taskId: "t1" }],
      rows,
      []
    );
  }

  it("list_my_tasks: a full page gives a cursor for the last task", async () => {
    await arrangeMyTasks([
      taskRow("a", "2026-11-01"),
      taskRow("b", "2026-11-02"),
      taskRow("c", "2026-11-03"),
    ]);
    const res = await listMyTasks(actor(), { limit: 2 });
    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks.map((t) => t.id)).toEqual(["a", "b"]);
    expect(h.limits).toEqual([3]);
    expect(
      JSON.parse(Buffer.from(res.nextCursor ?? "", "base64url").toString())
    ).toEqual({ k: "my_tasks", e: "2026-11-02", s: null, id: "b" });
  });

  it("list_my_tasks: the last page has no cursor", async () => {
    await arrangeMyTasks([taskRow("a", null)]);
    const res = await listMyTasks(actor(), { limit: 2 });
    expect(res).toMatchObject({ ok: true, nextCursor: null });
  });

  it("list_my_tasks: a cursor becomes a keyset condition, never an offset", async () => {
    await arrangeMyTasks([]);
    const cursor = encodeCursor("my_tasks", {
      e: "2026-11-02",
      s: null,
      id: "b",
    });
    await listMyTasks(actor(), { cursor });
    const where = render(h.wheres[2]);
    expect(where.sql).toContain("9999-12-31");
    expect(where.sql).toMatch(/\) > \(\$\d+::date, \$\d+::date, \$\d+\)/);
    expect(where.params).toEqual(
      expect.arrayContaining(["2026-11-02", "9999-12-31", "b"])
    );
  });

  it("refuses tampered and foreign cursors with the same message", async () => {
    expect(await listMyTasks(actor(), { cursor: "garbage!" })).toEqual({
      error: "Invalid cursor",
    });
    const foreign = encodeCursor("lists", { o: 1, i: "x" });
    expect(await listMyTasks(actor(), { cursor: foreign })).toEqual({
      error: "Invalid cursor",
    });
    expect(
      await searchTasks(actor(), {
        workspaceId: "ws-1",
        query: "hello",
        cursor: foreign,
      })
    ).toEqual({ error: "Invalid cursor" });
    expect(h.selectQueue).toHaveLength(0);
  });

  it("search_tasks: a forged timestamp in the cursor is Invalid cursor, not a database error", async () => {
    const forged = encodeCursor("search", {
      u: "2026-13-45 99:99:99",
      id: "t1",
    });
    expect(
      await searchTasks(actor(), {
        workspaceId: "ws-1",
        query: "hello",
        cursor: forged,
      })
    ).toEqual({ error: "Invalid cursor" });
    expect(h.selectQueue).toHaveLength(0);
  });

  it("search_tasks: pages by last update then id", async () => {
    const { getAccessibleSpaceIds } = await import("@/lib/permissions");
    vi.mocked(getAccessibleSpaceIds).mockResolvedValue(["sp-1"]);
    const hit = (id: string, key: string) => ({
      id,
      title: id,
      seqNumber: 1,
      priority: "NONE",
      statusId: "s",
      statusName: "Open",
      statusColor: "#fff",
      statusType: "OPEN",
      listId: "l1",
      listName: "L",
      spaceId: "sp-1",
      spaceName: "S",
      dueDateEnd: null,
      isArchived: false,
      sortKey: key,
    });
    h.selectQueue.push(
      [
        hit("a", "2026-10-27 10:00:00.123456+00"),
        hit("b", "2026-10-27 09:00:00+00"),
      ],
      []
    );
    const cursor = encodeCursor("search", {
      u: "2026-10-27 11:00:00.5+00",
      id: "z",
    });
    const res = await searchTasks(actor(), {
      workspaceId: "ws-1",
      query: "hello",
      limit: 1,
      cursor,
    });
    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks.map((t) => t.id)).toEqual(["a"]);
    expect(
      JSON.parse(Buffer.from(res.nextCursor ?? "", "base64url").toString())
    ).toEqual({ k: "search", u: "2026-10-27 10:00:00.123456+00", id: "a" });
    const where = render(h.wheres[0]);
    expect(where.sql).toContain("::timestamptz");
    expect(where.params).toEqual(
      expect.arrayContaining(["2026-10-27 11:00:00.5+00", "z"])
    );
  });
});

// ─── Card type, external ref and landing status ──────────────────────────────

// What drizzle throws when the ref index rejects an insert or update: the
// driver error sits in `cause`.
const refConflict = () =>
  Object.assign(new Error("Failed query"), {
    cause: { code: "23505", constraint_name: "task_list_external_ref_unique" },
  });

// A live task in the list that already holds the ref.
const heldBy = (over: Record<string, unknown> = {}) => ({
  id: "t-old",
  isArchived: false,
  parentTaskId: null,
  ...over,
});

// Makes the next transaction record whether its callback threw (a rollback).
function watchRollback() {
  const seen = { rolledBack: false };
  vi.mocked(db.transaction).mockImplementationOnce((async (
    cb: (t: typeof tx) => unknown
  ) => {
    try {
      return await cb(tx);
    } catch (error) {
      seen.rolledBack = true;
      throw error;
    }
  }) as never);
  return seen;
}

const expectNothingSent = () => {
  expect(h.writeActivityLog).not.toHaveBeenCalled();
  expect(h.createNotifications).not.toHaveBeenCalled();
  expect(h.refreshWorkspace).not.toHaveBeenCalled();
  expect(h.spaceRecipients).not.toHaveBeenCalled();
};

describe("createTask with a type and an external ref", () => {
  const withList = { ...base, listId: "l1" };
  // List check and landing status, then the ref lookup outside the transaction,
  // the card template lookup, and the ref lookup inside the transaction (after
  // the capacity gate). The template lookup is `[]`: no template. A test that
  // ends in a unique violation adds the re-lookup after these.
  const arrange = (outside: unknown[], inside: unknown[] = []) =>
    h.selectQueue.push(
      [{ id: "l1" }],
      [{ id: "s-todo" }],
      outside,
      [],
      inside
    );

  it("createTask stores type and externalRef", async () => {
    arrange([], []);
    const res = await createTask(actor(), {
      ...withList,
      type: "bug",
      externalRef: "  JIRA-1  ",
    });
    expect(res).toEqual({ taskId: expect.any(String), created: true });
    expect(h.txInserts[0].values).toMatchObject({
      type: "bug",
      externalRef: "JIRA-1",
      statusId: "s-todo",
    });
    // The lookup is scoped to the list, matches the trimmed ref exactly and
    // leaves out tasks in the Trash.
    const outside = render(h.wheres[2]);
    expect(outside.params).toEqual(expect.arrayContaining(["l1", "JIRA-1"]));
    expect(outside.sql).toContain('"deleted_at" is null');
    // The second lookup runs on the transaction, after the capacity gate.
    expect(tx.select).toHaveBeenCalledTimes(1);
    expect(h.requireTaskCapacity.mock.invocationCallOrder[0]).toBeLessThan(
      tx.select.mock.invocationCallOrder[0]
    );
  });

  it("a plain create stores the default type and no ref, and looks no ref up", async () => {
    h.selectQueue.push([{ id: "l1" }], [{ id: "s-todo" }]);
    await createTask(actor(), withList);
    expect(h.txInserts[0].values).toMatchObject({
      type: "task",
      externalRef: null,
    });
    expect(tx.select).not.toHaveBeenCalled();
    // The list check, the landing status and the card template lookup.
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(3);
  });

  it("a repeated ref returns the existing task with created false and writes nothing", async () => {
    arrange([heldBy()]);
    const res = await createTask(actor(), { ...withList, externalRef: "R-1" });
    expect(res).toEqual({ taskId: "t-old", created: false });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    expect(h.txInserts).toHaveLength(0);
    expectNothingSent();
  });

  it("a ref found inside the transaction rolls back and returns the existing task", async () => {
    arrange([], [heldBy()]);
    const seen = watchRollback();
    const res = await createTask(actor(), { ...withList, externalRef: "R-1" });
    expect(res).toEqual({ taskId: "t-old", created: false });
    // The gate had reserved a task number; the throw rolls it back.
    expect(h.requireTaskCapacity).toHaveBeenCalledWith(tx, "ws-1", 1);
    expect(seen.rolledBack).toBe(true);
    expect(h.txInserts).toHaveLength(0);
    expectNothingSent();
  });

  it("a unique violation on the ref index returns the existing task", async () => {
    // Both lookups miss; the insert loses the race; the re-lookup finds it.
    arrange([], []);
    h.selectQueue.push([heldBy({ id: "t-won" })]);
    tx.insert.mockImplementationOnce((() => ({
      values: () => Promise.reject(refConflict()),
    })) as never);
    const res = await createTask(actor(), { ...withList, externalRef: "R-1" });
    expect(res).toEqual({ taskId: "t-won", created: false });
    expectNothingSent();
  });

  describe("a ref held by a subtask is a clash, not a repeat", () => {
    const subtask = heldBy({ id: "t-sub", parentTaskId: "p9" });

    it("found before the transaction", async () => {
      arrange([subtask]);
      const res = await createTask(actor(), { ...withList, externalRef: "R" });
      expect(res).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
      expect(h.requireTaskCapacity).not.toHaveBeenCalled();
      expectNothingSent();
    });

    it("found inside the transaction, which rolls back", async () => {
      arrange([], [subtask]);
      const seen = watchRollback();
      const res = await createTask(actor(), { ...withList, externalRef: "R" });
      expect(res).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
      expect(seen.rolledBack).toBe(true);
      expect(h.txInserts).toHaveLength(0);
      expectNothingSent();
    });

    it("found after a unique violation", async () => {
      arrange([], []);
      h.selectQueue.push([subtask]);
      tx.insert.mockImplementationOnce((() => ({
        values: () => Promise.reject(refConflict()),
      })) as never);
      const res = await createTask(actor(), { ...withList, externalRef: "R" });
      expect(res).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
      expectNothingSent();
    });
  });

  it("any other database error on the insert is not swallowed", async () => {
    arrange([], []);
    tx.insert.mockImplementationOnce((() => ({
      values: () => Promise.reject(new Error("boom")),
    })) as never);
    await expect(
      createTask(actor(), { ...withList, externalRef: "R-1" })
    ).rejects.toThrow("boom");
  });

  it.each([
    ["a line break", "a\nb"],
    ["201 characters", "x".repeat(201)],
    ["only spaces", "   "],
  ])("an invalid ref (%s) is refused before any write", async (_n, ref) => {
    const res = await createTask(actor(), { ...withList, externalRef: ref });
    expect(res).toEqual({ error: EXTERNAL_REF_INVALID_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    expect(h.txInserts).toHaveLength(0);
  });

  // A crafted web call can send any JSON value where the type says string.
  it.each([
    ["a number", 5],
    ["an object", { ref: "x" }],
    ["a boolean", true],
  ])("a ref that is %s is refused, not thrown on", async (_n, ref) => {
    const res = await createTask(web(), {
      ...withList,
      externalRef: ref as never,
    });
    expect(res).toEqual({ error: EXTERNAL_REF_INVALID_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    expect(h.txInserts).toHaveLength(0);
  });

  it("a ref without a list is refused", async () => {
    const res = await createTask(actor(), { ...base, externalRef: "R-1" });
    expect(res).toEqual({ error: EXTERNAL_REF_NEEDS_LIST_ERROR });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("an unknown type is refused for every actor", async () => {
    const bad = { ...withList, type: "story" as never };
    expect(await createTask(actor(), bad)).toEqual({
      error: INVALID_TYPE_ERROR,
    });
    expect(await createTask(web(), bad)).toEqual({
      error: INVALID_TYPE_ERROR,
    });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("a top-level task may be an epic", async () => {
    arrange([], []);
    await createTask(actor(), { ...withList, type: "epic" });
    expect(h.txInserts[0].values).toMatchObject({ type: "epic" });
  });

  it("without statusId a new task lands on the todo role, not Plans", async () => {
    h.selectQueue.push([{ id: "l1" }], [{ id: "s-todo" }]);
    await createTask(actor(), withList);
    expect(h.txInserts[0].values).toMatchObject({ statusId: "s-todo" });
    // The landing select orders by the todo role, then OPEN, then board order,
    // so a Plans status that comes first on the board does not win.
    const order = h.orderBys[0].map((o) => render(o).sql);
    expect(order[0]).toContain(
      `case when "list_status"."role" = 'todo' then 0 when "list_status"."type" = 'OPEN' then 1 else 2 end`
    );
    expect(order[1]).toContain('"list_status"."order_index"');
  });

  it("a list with no statuses is refused", async () => {
    h.selectQueue.push([{ id: "l1" }], []);
    expect(await createTask(actor(), withList)).toEqual({
      error: "List has no statuses",
    });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });
});

describe("createSubtask with a status, type and ref", () => {
  const parent = (over: Record<string, unknown> = {}) => [
    {
      id: "p1",
      listId: null,
      spaceId: "sp-1",
      workspaceId: "ws-1",
      parentTaskId: null,
      ...over,
    },
  ];
  const sub = { parentTaskId: "p1", title: "Sub" };

  it("createSubtask uses the given status of the parent's list", async () => {
    h.selectQueue.push(parent({ listId: "l1" }), [{ id: "s-given" }]);
    const res = await createSubtask(actor(), { ...sub, statusId: "s-given" });
    expect(res).toEqual({ taskId: expect.any(String), created: true });
    expect(h.txInserts[0].values).toMatchObject({
      statusId: "s-given",
      listId: "l1",
    });
    const q = render(h.wheres[1]);
    expect(q.sql).toContain('"list_status"."list_id" = $');
    expect(q.params).toEqual(expect.arrayContaining(["s-given", "l1"]));
  });

  it("createSubtask refuses a status of another list", async () => {
    h.selectQueue.push(parent({ listId: "l1" }), []);
    expect(
      await createSubtask(actor(), { ...sub, statusId: "elsewhere" })
    ).toEqual({ error: "Status not found" });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("a listless parent has no statuses to pick from", async () => {
    h.selectQueue.push(parent());
    expect(await createSubtask(actor(), { ...sub, statusId: "s1" })).toEqual({
      error: "Status not found",
    });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("without statusId a subtask lands where a new task would", async () => {
    h.selectQueue.push(parent({ listId: "l1" }), [{ id: "s-todo" }]);
    await createSubtask(actor(), sub);
    expect(h.txInserts[0].values).toMatchObject({ statusId: "s-todo" });
    expect(render(h.orderBys[0][0]).sql).toContain(
      `"list_status"."role" = 'todo'`
    );
  });

  it("createSubtask with an epic type is refused", async () => {
    expect(await createSubtask(actor(), { ...sub, type: "epic" })).toEqual({
      error: EPIC_SUBTASK_ERROR,
    });
    expect(await createSubtask(web(), { ...sub, type: "epic" })).toEqual({
      error: EPIC_SUBTASK_ERROR,
    });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("an unknown type is refused", async () => {
    expect(
      await createSubtask(actor(), { ...sub, type: "story" as never })
    ).toEqual({ error: INVALID_TYPE_ERROR });
  });

  it("stores a type other than epic", async () => {
    h.selectQueue.push(parent());
    await createSubtask(actor(), { ...sub, type: "bug" });
    expect(h.txInserts[0].values).toMatchObject({ type: "bug" });
  });

  it("stores workspace tags in the same transaction", async () => {
    h.selectQueue.push(parent(), [{ id: "g1" }]);
    const res = await createSubtask(actor(), { ...sub, tagIds: ["g1"] });
    expect(res).toHaveProperty("taskId");
    const tagInsert = h.txInserts.find((i) => i.table === taskTag);
    expect(tagInsert?.values).toEqual([
      { taskId: (res as { taskId: string }).taskId, tagId: "g1" },
    ]);
    // The tag lookup is limited to the parent's workspace.
    expect(render(h.wheres[1]).params).toEqual(
      expect.arrayContaining(["g1", "ws-1"])
    );
  });

  it("refuses a tag of another workspace before the gate", async () => {
    h.selectQueue.push(parent(), []);
    expect(await createSubtask(actor(), { ...sub, tagIds: ["g9"] })).toEqual({
      error: "Tag not found",
    });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("a repeated ref under the same parent returns the existing subtask", async () => {
    h.selectQueue.push(
      parent({ listId: "l1" }),
      [{ id: "s-todo" }],
      [heldBy({ parentTaskId: "p1" })]
    );
    const res = await createSubtask(actor(), { ...sub, externalRef: "R-2" });
    expect(res).toEqual({ taskId: "t-old", created: false });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    expectNothingSent();
  });

  it.each([
    ["another parent's subtask", { parentTaskId: "other" }],
    ["a top-level task", { parentTaskId: null }],
  ])("a ref held by %s is refused, not returned", async (_n, over) => {
    h.selectQueue.push(
      parent({ listId: "l1" }),
      [{ id: "s-todo" }],
      [heldBy(over)]
    );
    expect(
      await createSubtask(actor(), { ...sub, externalRef: "R-2" })
    ).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expectNothingSent();
  });

  it("a ref found inside the transaction under another parent rolls back and is refused", async () => {
    // Parent, landing status, outside lookup, template lookup, then the lookup
    // in the transaction.
    h.selectQueue.push(
      parent({ listId: "l1" }),
      [{ id: "s-todo" }],
      [],
      [],
      [heldBy({ parentTaskId: "other" })]
    );
    const seen = watchRollback();
    expect(
      await createSubtask(actor(), { ...sub, externalRef: "R-2" })
    ).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expect(seen.rolledBack).toBe(true);
    expect(h.txInserts).toHaveLength(0);
  });

  it("a unique violation on the ref index returns the subtask that won", async () => {
    h.selectQueue.push(
      parent({ listId: "l1" }),
      [{ id: "s-todo" }],
      [],
      [],
      [],
      [heldBy({ id: "t-won", parentTaskId: "p1" })]
    );
    tx.insert.mockImplementationOnce((() => ({
      values: () => Promise.reject(refConflict()),
    })) as never);
    expect(
      await createSubtask(actor(), { ...sub, externalRef: "R-2" })
    ).toEqual({ taskId: "t-won", created: false });
  });

  it("a ref on a listless parent is refused", async () => {
    h.selectQueue.push(parent());
    expect(
      await createSubtask(actor(), { ...sub, externalRef: "R-2" })
    ).toEqual({ error: EXTERNAL_REF_NEEDS_LIST_ERROR });
  });

  it("an invalid ref is refused before any write", async () => {
    expect(
      await createSubtask(actor(), { ...sub, externalRef: "a\nb" })
    ).toEqual({ error: EXTERNAL_REF_INVALID_ERROR });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("a ref that is not a string is refused, not thrown on", async () => {
    expect(
      await createSubtask(web(), { ...sub, externalRef: 5 as never })
    ).toEqual({ error: EXTERNAL_REF_INVALID_ERROR });
    expect(db.select).not.toHaveBeenCalled();
  });
});

describe("updateTask with a type and an external ref", () => {
  const existing = (over: Record<string, unknown> = {}) => [
    {
      title: "Old",
      priority: "NONE",
      description: null,
      dueDateEnd: null,
      type: "task",
      externalRef: "OLD-1",
      parentTaskId: null,
      listId: "l1",
      ...over,
    },
  ];
  const metas = () => h.writeActivityLog.mock.calls.map((c) => [c[2], c[3]]);

  it("updateTask logs type_changed and external_ref_changed", async () => {
    h.selectQueue.push(existing(), []);
    const res = await updateTask(actor(), "t1", {
      type: "bug",
      externalRef: " NEW-2 ",
    });
    expect(res).toEqual({ ok: true });
    expect(h.updateSets[0]).toMatchObject({
      type: "bug",
      externalRef: "NEW-2",
    });
    expect(metas()).toEqual([
      ["type_changed", { from: "task", to: "bug", source: "mcp" }],
      ["external_ref_changed", { from: "OLD-1", to: "NEW-2", source: "mcp" }],
    ]);
    // The clash lookup: this list, the new ref, and not the task itself.
    const q = render(h.wheres[1]);
    expect(q.params).toEqual(expect.arrayContaining(["l1", "NEW-2", "t1"]));
    expect(q.sql).toContain('"deleted_at" is null');
    expect(q.sql).toContain('"task"."id" not in (');
  });

  it("the web logs the same events without a source", async () => {
    h.selectQueue.push(existing(), []);
    await updateTask(web(), "t1", { type: "chore", externalRef: "NEW-2" });
    expect(metas()).toEqual([
      ["type_changed", { from: "task", to: "chore" }],
      ["external_ref_changed", { from: "OLD-1", to: "NEW-2" }],
    ]);
  });

  it("an agent's events carry its id", async () => {
    // The grant cap needs the real level ladder and a readable owner level.
    const actual =
      await vi.importActual<typeof import("@/lib/permissions")>(
        "@/lib/permissions"
      );
    vi.mocked(hasPermissionLevel).mockImplementation(actual.hasPermissionLevel);
    vi.mocked(getSpacePermission).mockResolvedValue("full_access");
    try {
      h.selectQueue.push(existing(), []);
      await updateTask(
        actor({
          agent: {
            id: "ag-1",
            name: "Bot",
            image: null,
            workspaceId: "ws-1",
            grants: { "sp-1": "full_access" },
          },
        }),
        "t1",
        { type: "bug" }
      );
      expect(h.writeActivityLog.mock.calls[0][3]).toEqual({
        from: "task",
        to: "bug",
        source: "mcp",
        agentId: "ag-1",
      });
    } finally {
      vi.mocked(hasPermissionLevel).mockReset();
      vi.mocked(getSpacePermission).mockReset();
    }
  });

  it("clearing the ref needs no lookup and logs the old value", async () => {
    h.selectQueue.push(existing());
    await updateTask(actor(), "t1", { externalRef: null });
    expect(h.updateSets[0]).toMatchObject({ externalRef: null });
    expect(metas()).toEqual([
      ["external_ref_changed", { from: "OLD-1", to: null, source: "mcp" }],
    ]);
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("updateTask refuses a ref another task in the list holds", async () => {
    h.selectQueue.push(existing(), [{ id: "other" }]);
    const res = await updateTask(actor(), "t1", { externalRef: "TAKEN" });
    expect(res).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expect(db.update).not.toHaveBeenCalled();
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a unique violation on the update reads the same", async () => {
    h.selectQueue.push(existing(), []);
    vi.mocked(db.update).mockImplementationOnce((() => ({
      set: () => ({ where: () => Promise.reject(refConflict()) }),
    })) as never);
    expect(await updateTask(actor(), "t1", { externalRef: "RACE" })).toEqual({
      error: EXTERNAL_REF_TAKEN_ERROR,
    });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("no file is deleted when the update is refused, and they go once it succeeds", async () => {
    const kept = {
      type: "doc",
      content: [
        { type: "noteImage", attrs: { attachmentId: "kept", fileKey: "k" } },
      ],
    };
    const gone = [{ id: "gone", fileUrl: "attachments/ws-1/t1/gone/a.png" }];

    // A ref race refuses the update: the unreferenced image stays.
    h.selectQueue.push(existing(), [], gone);
    vi.mocked(db.update).mockImplementationOnce((() => ({
      set: () => ({ where: () => Promise.reject(refConflict()) }),
    })) as never);
    expect(
      await updateTask(actor(), "t1", { description: kept, externalRef: "RACE" })
    ).toEqual({ error: EXTERNAL_REF_TAKEN_ERROR });
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();

    // The same save without a race deletes the file and its row.
    h.selectQueue.push(existing(), [], gone);
    await updateTask(actor(), "t1", { description: kept, externalRef: "OK" });
    expect(h.storageDelete).toHaveBeenCalledWith(
      "attachments/ws-1/t1/gone/a.png"
    );
    expect(db.delete).toHaveBeenCalledTimes(1);
  });

  it("updateTask makes no ref lookup when externalRef is absent", async () => {
    h.selectQueue.push(existing());
    await updateTask(web(), "t1", { title: "New" });
    // Only the existing-row select, as before.
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("an unchanged ref makes no lookup and no event", async () => {
    h.selectQueue.push(existing());
    await updateTask(actor(), "t1", { externalRef: "OLD-1", type: "task" });
    expect(db.select).toHaveBeenCalledTimes(1);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("refuses an invalid ref and an unknown type before any select", async () => {
    expect(await updateTask(actor(), "t1", { externalRef: "a\nb" })).toEqual({
      error: EXTERNAL_REF_INVALID_ERROR,
    });
    expect(await updateTask(web(), "t1", { type: "story" as never })).toEqual({
      error: INVALID_TYPE_ERROR,
    });
    expect(db.select).not.toHaveBeenCalled();
  });

  it.each([
    ["a number", 5],
    ["an object", { ref: "x" }],
    ["a boolean", false],
  ])("a ref that is %s is refused, not thrown on", async (_n, ref) => {
    expect(
      await updateTask(web(), "t1", { externalRef: ref as never })
    ).toEqual({ error: EXTERNAL_REF_INVALID_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("a subtask can't become an epic", async () => {
    h.selectQueue.push(existing({ parentTaskId: "p0" }));
    expect(await updateTask(actor(), "t1", { type: "epic" })).toEqual({
      error: EPIC_SUBTASK_ERROR,
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("a task without a list can't take a ref", async () => {
    h.selectQueue.push(existing({ listId: null, externalRef: null }));
    expect(await updateTask(actor(), "t1", { externalRef: "R" })).toEqual({
      error: EXTERNAL_REF_NEEDS_LIST_ERROR,
    });
  });
});

describe("completeTask picks the done role", () => {
  it("completeTask prefers the done role over an earlier CLOSED status", async () => {
    // done lookup, then setTaskStatus: status, old name, watchers
    h.selectQueue.push(
      [{ id: "s-done" }],
      [{ id: "s-done", name: "Done", type: "CLOSED" }],
      [{ name: "Todo" }],
      []
    );
    vi.mocked(db.update).mockReturnValueOnce({
      set: () => ({
        where: () => ({ returning: () => Promise.resolve([{ id: "t1" }]) }),
      }),
    } as never);
    const res = await completeTask(actor(), "t1");
    expect(res).toMatchObject({ ok: true, status: { id: "s-done" } });
    const where = render(h.wheres[0]);
    expect(where.params).toEqual(expect.arrayContaining(["l1", "CLOSED"]));
    // Cancelled sits earlier on the board, but the done role sorts first.
    const order = h.orderBys[0].map((o) => render(o).sql);
    expect(order[0]).toContain(
      `case when "list_status"."role" = 'done' then 0 else 1 end`
    );
    expect(order[1]).toContain('"list_status"."order_index"');
  });
});

describe("moving a task into a waiting_on_owner status", () => {
  const WAITING = {
    id: "s2",
    name: "Waiting on You",
    type: "ACTIVE",
    role: "waiting_on_owner",
  };
  const returning = (rows: unknown[]) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["set", "where"]) {
      chain[m] = () => chain;
    }
    chain.returning = () => Promise.resolve(rows);
    return chain as never;
  };
  const botActor = () =>
    actor({
      agent: {
        id: "ag-1",
        name: "Bot",
        image: null,
        workspaceId: "ws-1",
        grants: { "sp-1": "full_access" },
      },
    });
  // The agent cap needs the real level ladder and a readable owner level.
  beforeEach(async () => {
    const actual =
      await vi.importActual<typeof import("@/lib/permissions")>(
        "@/lib/permissions"
      );
    vi.mocked(hasPermissionLevel).mockImplementation(actual.hasPermissionLevel);
    vi.mocked(getSpacePermission).mockResolvedValue("full_access");
  });
  afterEach(() => {
    vi.mocked(hasPermissionLevel).mockReset();
    vi.mocked(getSpacePermission).mockReset();
  });
  const waitingCall = () =>
    h.createNotifications.mock.calls
      .map(([c]) => c)
      .find((c) => c.triggerType === "waiting_on_you");
  const statusCall = () =>
    h.createNotifications.mock.calls
      .map(([c]) => c)
      .find((c) => c.triggerType === "task_status_changed");

  // Select order: new status, old status name, watchers, then (only for the
  // waiting role) the assignees.
  function arrange(opts: {
    status?: Record<string, unknown>;
    watchers?: string[];
    assignees?: string[];
  }) {
    h.resolveTaskContext.mockResolvedValue({
      taskId: "t1",
      workspaceId: "ws-1",
      spaceId: "sp-1",
      listId: "l1",
      statusId: "s1",
      title: "Fix login",
    });
    h.selectQueue.push(
      [opts.status ?? WAITING],
      [{ name: "Todo" }],
      (opts.watchers ?? []).map((userId) => ({ userId })),
      (opts.assignees ?? []).map((userId) => ({ userId }))
    );
    vi.mocked(db.update).mockReturnValueOnce(returning([{ id: "t1" }]));
  }
  const move = (who: Actor, statusId = "s2") =>
    setTaskStatus(who, "t1", statusId, { sameListOnly: true });

  it("moving into a waiting_on_owner status notifies human assignees with waiting_on_you", async () => {
    arrange({ assignees: ["a1", "a2"] });
    await move(web());
    expect(waitingCall()).toEqual({
      workspaceId: "ws-1",
      actorId: "u1",
      actorAgentId: undefined,
      recipientIds: ["a1", "a2"],
      includeActorUser: false,
      triggerType: "waiting_on_you",
      entityType: "TASK",
      entityId: "t1",
      title: 'Dana is waiting on you: "Fix login"',
      muteCheckEntityIds: ["t1"],
    });
  });

  it("an agent's move also notifies its owner with includeActorUser", async () => {
    arrange({ assignees: ["a1"] });
    await move(botActor());
    const sent = waitingCall();
    expect(sent.recipientIds).toEqual(["a1", "u1"]);
    expect(sent.includeActorUser).toBe(true);
    expect(sent.actorAgentId).toBe("ag-1");
    expect(sent.title).toBe('Bot (agent) is waiting on you: "Fix login"');
  });

  it("an MCP move without a session names the person as an agent", async () => {
    arrange({ assignees: [] });
    await move(actor({ name: "Rohit" }));
    const sent = waitingCall();
    expect(sent.recipientIds).toEqual(["u1"]);
    expect(sent.includeActorUser).toBe(true);
    expect(sent.title).toBe('Rohit (agent) is waiting on you: "Fix login"');
  });

  it("a session's move names the session, like other notifications", async () => {
    arrange({ assignees: ["a1"] });
    await move(
      actor({
        name: "Rohit",
        session: {
          id: "se-1",
          name: "Laptop",
          label: null,
          parentAgentId: null,
          hasWritten: true,
        },
      })
    );
    const sent = waitingCall();
    expect(sent.actorAgentId).toBe("se-1");
    expect(sent.title).toBe(
      'Laptop (agent for Rohit) is waiting on you: "Fix login"'
    );
  });

  it("a web person's move passes includeActorUser false", async () => {
    // The mover is an assignee too: the web self-filter still drops them.
    arrange({ assignees: ["u1", "a1"] });
    await move(web());
    const sent = waitingCall();
    expect(sent.includeActorUser).toBe(false);
    expect(sent.recipientIds).toEqual(["u1", "a1"]);
  });

  it("waiting recipients don't also get task_status_changed", async () => {
    arrange({ watchers: ["a1", "u1", "w1"], assignees: ["a1"] });
    await move(botActor());
    expect(statusCall().recipientIds).toEqual(["w1"]);
    expect(waitingCall().recipientIds).toEqual(["a1", "u1"]);
  });

  it("no task_status_changed goes out when every watcher is a waiting recipient", async () => {
    arrange({ watchers: ["a1"], assignees: ["a1"] });
    await move(web());
    expect(statusCall()).toBeUndefined();
    expect(waitingCall().recipientIds).toEqual(["a1"]);
  });

  it("a waiting move with nobody to tell sends no waiting_on_you", async () => {
    arrange({ watchers: [], assignees: [] });
    await move(web());
    expect(waitingCall()).toBeUndefined();
  });

  it("a status without the role makes no assignee select", async () => {
    arrange({
      status: { id: "s2", name: "Review", type: "ACTIVE", role: "in_review" },
      watchers: ["w1"],
      assignees: ["a1"],
    });
    await move(web());
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(3);
    expect(h.selectQueue).toHaveLength(1);
    expect(waitingCall()).toBeUndefined();
    expect(statusCall().recipientIds).toEqual(["w1"]);
  });

  it("a failure while notifying is logged; the committed move still reports ok and refreshes", async () => {
    arrange({
      status: { id: "s2", name: "Done", type: "CLOSED", role: "done" },
      watchers: ["w1"],
    });
    // Status look-up and old-status name read normally; the watcher select fails.
    const real = vi.mocked(db.select).getMockImplementation() as never;
    vi.mocked(db.select)
      .mockImplementationOnce(real)
      .mockImplementationOnce(real)
      .mockImplementationOnce((() => {
        throw new Error("select failed");
      }) as never);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await move(web());

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(errorSpy).toHaveBeenCalled();
    expect(h.refreshWorkspace).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("re-setting the same waiting status sends nothing", async () => {
    arrange({ status: { ...WAITING, id: "s1" }, assignees: ["a1"] });
    const res = await move(web(), "s1");
    expect(res).toMatchObject({ ok: true, changed: false });
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(1);
    expect(h.createNotifications).not.toHaveBeenCalled();
  });
});

describe("waitingActorName", () => {
  it("names a web person plainly", () => {
    expect(waitingActorName(web())).toBe("Dana");
  });
  it("falls back to the email for an MCP person without a name", () => {
    expect(waitingActorName(actor({ name: null }))).toBe("dana@x.io (agent)");
  });
});

describe("createTask and createSubtask with notify false", () => {
  const description = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "mention", attrs: { id: "u3", label: "Mo" } }],
      },
    ],
  };

  it("createTask with notify false sends no notification and skips the project member lookup", async () => {
    h.selectQueue.push([{ userId: "u2", name: "Eli", email: "e@x.io" }]);
    const res = await createTask(actor(), {
      ...base,
      assigneeIds: ["u2"],
      description,
      notify: false,
    });
    expect(res).toHaveProperty("taskId");
    expect(h.createNotifications).not.toHaveBeenCalled();
    expect(h.spaceRecipients).not.toHaveBeenCalled();
    // The assignee is still recorded.
    expect(h.txInserts.some((i) => i.table === taskAssignee)).toBe(true);
  });

  it("createTask with notify false still logs task_created and refreshes", async () => {
    h.selectQueue.push([{ id: "l1" }], [{ id: "open1" }]);
    await createTask(actor(), { ...base, listId: "l1", notify: false });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      expect.any(String),
      "u1",
      "task_created",
      { title: "New task", source: "mcp" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: expect.any(String) }
    );
  });

  it("createTask without notify still notifies", async () => {
    h.selectQueue.push([{ userId: "u2", name: "Eli", email: "e@x.io" }]);
    await createTask(actor(), { ...base, assigneeIds: ["u2"] });
    expect(h.createNotifications).toHaveBeenCalled();
    expect(h.spaceRecipients).toHaveBeenCalled();
  });

  it("createSubtask with notify false sends nothing", async () => {
    h.selectQueue.push(
      [
        {
          id: "p1",
          listId: null,
          spaceId: "sp-1",
          workspaceId: "ws-1",
          parentTaskId: null,
        },
      ],
      [{ userId: "u2", name: "Eli", email: "e@x.io" }]
    );
    const res = await createSubtask(actor(), {
      parentTaskId: "p1",
      title: "Sub",
      assigneeIds: ["u2"],
      description,
      notify: false,
    });
    expect(res).toHaveProperty("taskId");
    expect(h.createNotifications).not.toHaveBeenCalled();
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      expect.any(String),
      "u1",
      "subtask_created",
      { title: "Sub", parentTaskId: "p1", source: "mcp" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalled();
  });
});
