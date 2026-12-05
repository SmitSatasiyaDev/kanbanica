import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// applySystemStatusChange is the one write a webhook makes to a card's status.
// It must decide under the row lock, so a card a person just closed is never
// moved back, and every query is scoped by the workspace the caller names.

type Select = { lock?: string; where?: unknown; inTx: boolean };
type Update = { set?: unknown; where?: unknown; inTx: boolean };

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  selects: [] as Select[],
  updates: [] as Update[],
  inTx: false,
  order: [] as string[],
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({
  writeActivityLog: (...args: unknown[]) => {
    h.order.push("activity");
    return h.writeActivityLog(...args);
  },
}));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: (...args: unknown[]) => {
    h.order.push("notify");
    return h.createNotifications(...args);
  },
}));
vi.mock("@/lib/storage", () => ({ storage: { url: vi.fn() } }));
vi.mock("@/lib/workspace-limits", () => ({ requireTaskCapacity: vi.fn() }));
vi.mock("@/lib/space-recipients", () => ({ spaceRecipientUserIds: vi.fn() }));
vi.mock("@/lib/permissions", () => ({
  hasPermissionLevel: vi.fn(),
  getSpacePermission: vi.fn(),
  requireViewAccess: vi.fn(),
  requireEditAccess: vi.fn(),
  canAccessSpace: vi.fn(),
  getWorkspaceMembership: vi.fn(),
  getAccessibleSpaceIds: vi.fn(async () => []),
}));
vi.mock("@/lib/services/task-context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-context")>();
  return { ...actual, resolveTaskContext: vi.fn() };
});
vi.mock("@/lib/db", () => {
  function selectChain() {
    const rows = h.selectQueue.shift() ?? [];
    const call: Select = { inTx: h.inTx };
    h.selects.push(call);
    h.order.push("select");
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "leftJoin", "innerJoin", "orderBy", "limit"]) {
      chain[m] = () => chain;
    }
    chain.where = (w: unknown) => {
      call.where = w;
      return chain;
    };
    chain.for = (mode: string) => {
      call.lock = mode;
      return chain;
    };
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  }
  const db = {
    select: selectChain,
    update: () => {
      const call: Update = { inTx: h.inTx };
      h.updates.push(call);
      h.order.push("update");
      const chain: Record<string, unknown> = {};
      chain.set = (s: unknown) => {
        call.set = s;
        return chain;
      };
      chain.where = (w: unknown) => {
        call.where = w;
        return chain;
      };
      chain.returning = () => Promise.resolve([{ id: "t1" }]);
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(undefined).then(resolve);
      return chain;
    },
    transaction: async (cb: (tx: unknown) => unknown) => {
      h.inTx = true;
      h.order.push("begin");
      try {
        return await cb(db);
      } finally {
        h.inTx = false;
        h.order.push("commit");
      }
    },
  };
  return { db };
});

import { githubWriter } from "@/lib/services/system-writer";
import { applySystemStatusChange } from "@/lib/services/task-service";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

const TODO = { id: "s-todo", name: "Todo", type: "OPEN", role: "todo" };
const REVIEW = {
  id: "s-review",
  name: "In Review",
  type: "ACTIVE",
  role: "in_review",
};
const DONE = { id: "s-done", name: "Done", type: "CLOSED", role: "done" };

const taskRow = (over: Record<string, unknown> = {}) => ({
  statusId: "s-todo",
  listId: "l1",
  isArchived: false,
  title: "Fix login",
  ...over,
});

const startable = (current: { type: string; role: string | null }) =>
  current.type === "OPEN";

function run(over: Record<string, unknown> = {}) {
  return applySystemStatusChange({
    taskId: "t1",
    workspaceId: "ws-1",
    statusId: "s-review",
    writer: githubWriter("d-1"),
    extraMeta: { trigger: "pull_request_opened" },
    allowFrom: startable,
    ...over,
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.selects.length = 0;
  h.updates.length = 0;
  h.order.length = 0;
  h.inTx = false;
});

describe("applySystemStatusChange", () => {
  it("locks the task row FOR UPDATE inside the transaction, scoped by workspace and not trashed", async () => {
    h.selectQueue.push([taskRow()], [TODO, REVIEW], []);
    const res = await run();
    expect(res).toEqual({ changed: true });

    const lock = h.selects[0];
    expect(lock.lock).toBe("update");
    expect(lock.inTx).toBe(true);
    const where = render(lock.where);
    expect(where.sql).toContain('"task"."id" =');
    expect(where.sql).toContain('"task"."workspace_id" =');
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.params).toEqual(expect.arrayContaining(["t1", "ws-1"]));
  });

  it("writes the new status in the same transaction, scoped by workspace", async () => {
    h.selectQueue.push([taskRow()], [TODO, REVIEW], []);
    await run();

    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].inTx).toBe(true);
    expect(h.updates[0].set).toMatchObject({ statusId: "s-review" });
    const where = render(h.updates[0].where);
    expect(where.sql).toContain('"task"."workspace_id" =');
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.params).toEqual(expect.arrayContaining(["t1", "ws-1"]));
  });

  it("reads the two statuses from the task's own list", async () => {
    h.selectQueue.push([taskRow()], [TODO, REVIEW], []);
    await run();
    const where = render(h.selects[1].where);
    expect(where.sql).toContain('"list_status"."list_id" =');
    expect(where.params).toEqual(
      expect.arrayContaining(["l1", "s-todo", "s-review"])
    );
  });

  it("re-checks the allowed-from rule under the lock: a card a person just closed stays closed", async () => {
    h.selectQueue.push([taskRow({ statusId: "s-done" })], [DONE, REVIEW], []);
    const res = await run();
    expect(res).toEqual({ changed: false });
    expect(h.updates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("an activity log that fails after the commit is logged by name, does not fail the move and does not skip the notification", async () => {
    h.selectQueue.push([taskRow()], [TODO, REVIEW], [{ userId: "w1" }]);
    h.writeActivityLog.mockRejectedValueOnce(new RangeError("secret detail"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await run()).toEqual({ changed: true });
    expect(h.updates).toHaveLength(1);
    expect(h.createNotifications).toHaveBeenCalledTimes(1);
    const logged = spy.mock.calls.flat().join(" ");
    expect(logged).toContain(
      "[task-status] system status change follow-up failed:"
    );
    expect(logged).toContain("RangeError");
    expect(logged).not.toContain("secret detail");
    expect(logged).not.toContain("[github]");
    spy.mockRestore();
  });

  it("a notification that throws after the commit is logged by name and does not fail the move", async () => {
    h.selectQueue.push([taskRow()], [TODO, REVIEW], [{ userId: "u1" }]);
    h.createNotifications.mockImplementationOnce(() => {
      throw new TypeError("notify down");
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await run()).toEqual({ changed: true });
    // The activity row was written before the notification threw.
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    const logged = spy.mock.calls.flat().join(" ");
    expect(logged).toContain(
      "[task-status] system status change follow-up failed:"
    );
    expect(logged).toContain("TypeError");
    expect(logged).not.toContain("notify down");
    spy.mockRestore();
  });

  it("passes the locked row's current type and role to the rule", async () => {
    const rule = vi.fn(() => true);
    h.selectQueue.push([taskRow()], [TODO, REVIEW], []);
    await run({ allowFrom: rule });
    expect(rule).toHaveBeenCalledWith({ type: "OPEN", role: "todo" });
  });

  it("does nothing for a task of another workspace, a trashed task or a missing one", async () => {
    h.selectQueue.push([]);
    expect(await run({ workspaceId: "ws-other" })).toEqual({ changed: false });
    expect(h.updates).toHaveLength(0);
    expect(h.selects).toHaveLength(1);
  });

  it("does not move an archived task", async () => {
    h.selectQueue.push([taskRow({ isArchived: true })]);
    expect(await run()).toEqual({ changed: false });
    expect(h.updates).toHaveLength(0);
  });

  it("does not move a task with no list or no status", async () => {
    h.selectQueue.push([taskRow({ listId: null })]);
    expect(await run()).toEqual({ changed: false });
    h.selectQueue.push([taskRow({ statusId: null })]);
    expect(await run()).toEqual({ changed: false });
    expect(h.updates).toHaveLength(0);
  });

  it("does nothing when the task is already in the target status", async () => {
    h.selectQueue.push([taskRow({ statusId: "s-review" })]);
    expect(await run()).toEqual({ changed: false });
    expect(h.updates).toHaveLength(0);
  });

  it("refuses a target status that is not in the task's own list", async () => {
    // The list holds the current status only.
    h.selectQueue.push([taskRow()], [TODO]);
    expect(await run({ statusId: "s-elsewhere" })).toEqual({ changed: false });
    expect(h.updates).toHaveLength(0);
  });

  it("logs and notifies after the commit, as user system:github with source and delivery", async () => {
    h.selectQueue.push([taskRow()], [TODO, REVIEW], [{ userId: "w1" }]);
    await run();

    expect(h.order.indexOf("commit")).toBeGreaterThan(
      h.order.indexOf("update")
    );
    expect(h.order.indexOf("activity")).toBeGreaterThan(
      h.order.indexOf("commit")
    );
    expect(h.order.indexOf("notify")).toBeGreaterThan(
      h.order.indexOf("commit")
    );

    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "system:github",
      "status_changed",
      {
        from: "s-todo",
        to: "s-review",
        from_status_name: "Todo",
        to_status_name: "In Review",
        source: "github",
        delivery: "d-1",
        trigger: "pull_request_opened",
      }
    );
  });

  it("tells the watchers 'GitHub changed status of ...' for an open move", async () => {
    h.selectQueue.push([taskRow()], [TODO, REVIEW], [{ userId: "w1" }]);
    await run();
    expect(h.createNotifications).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      actorId: "system:github",
      recipientIds: ["w1"],
      triggerType: "task_status_changed",
      entityType: "TASK",
      entityId: "t1",
      title: 'GitHub changed status of "Fix login" to "In Review"',
      muteCheckEntityIds: ["t1"],
    });
  });

  it("tells the watchers 'GitHub completed ...' for a move into a closed status", async () => {
    h.selectQueue.push([taskRow()], [TODO, DONE], [{ userId: "w1" }]);
    await run({ statusId: "s-done" });
    expect(h.createNotifications).toHaveBeenCalledWith(
      expect.objectContaining({
        triggerType: "task_completed",
        title: 'GitHub completed "Fix login"',
      })
    );
  });

  it("sends nothing when nobody watches the task", async () => {
    h.selectQueue.push([taskRow()], [TODO, REVIEW], []);
    await run();
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("does not refresh: the caller refreshes once per changed task", async () => {
    h.selectQueue.push([taskRow()], [TODO, REVIEW], []);
    await run();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });
});
