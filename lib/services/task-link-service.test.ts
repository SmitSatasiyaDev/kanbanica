import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { taskDependency, taskExternalLink, taskLink } from "@/db/schema";
import type { Actor } from "@/lib/services/actor";
import type { TaskContext } from "@/lib/services/task-context";
import {
  DUPLICATE_ALREADY_ERROR,
  DUPLICATE_CHAIN_ERROR,
  DUPLICATE_HAS_DUPLICATES_ERROR,
  EXTERNAL_LINK_LIMIT_ERROR,
  EXTERNAL_LINK_NOT_FOUND,
  EXTERNAL_TITLE_ERROR,
  EXTERNAL_URL_ERROR,
  LINK_CROSS_WORKSPACE_ERROR,
  LINK_CYCLE_ERROR,
  LINK_LIMIT_ERROR,
  LINK_SELF_ERROR,
  LINK_TARGET_NOT_FOUND,
  PR_STATE_KIND_ERROR,
} from "@/lib/task-links";

type Rows = unknown[];
type WriteResult = Rows | Error;

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  selectWheres: [] as unknown[],
  selectOrders: [] as unknown[][],
  inserts: [] as { table: unknown; values: unknown }[],
  insertQueue: [] as unknown[],
  updates: [] as { table: unknown; set: unknown }[],
  updateWheres: [] as unknown[],
  updateQueue: [] as unknown[],
  deletes: [] as { table: unknown; where: unknown }[],
  deleteQueue: [] as unknown[],
  // What ran, in order: "begin", "lock", "select", "insert".
  order: [] as string[],
  locks: [] as unknown[],
  // Edit level per space id (absent: no access).
  perms: {} as Record<string, "view" | "edit" | "full_access">,
  // Spaces the actor can view (absent: visible).
  hidden: [] as string[],
  accessible: {} as Record<string, string[]>,
  memberships: {} as Record<string, { role: string; status: string } | null>,
  ctxs: {} as Record<string, unknown>,
  wouldCreateCycle: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/task-dependency-cycle", () => ({
  wouldCreateCycle: h.wouldCreateCycle,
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
    canAccessSpace: vi.fn(
      async (_u: string, _w: string, space: string) => !h.hidden.includes(space)
    ),
    getAccessibleSpaceIds: vi.fn(
      async (_u: string, ws: string) => h.accessible[ws] ?? []
    ),
    getWorkspaceMembership: vi.fn(
      async (_u: string, ws: string) => h.memberships[ws] ?? null
    ),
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

function selectChain() {
  h.order.push("select");
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "leftJoin", "innerJoin", "groupBy", "limit"]) {
    chain[m] = () => chain;
  }
  chain.orderBy = (...o: unknown[]) => {
    h.selectOrders.push(o);
    return chain;
  };
  chain.where = (w: unknown) => {
    h.selectWheres.push(w);
    return chain;
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

// A write answers with the next queued result: rows, or an Error to throw.
function next(queue: unknown[]): Promise<Rows> {
  const item = queue.shift() as WriteResult | undefined;
  if (item instanceof Error) {
    return Promise.reject(item);
  }
  return Promise.resolve(item ?? []);
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    insert: vi.fn((table: unknown) => {
      const chain: Record<string, unknown> = {};
      chain.values = (values: unknown) => {
        h.inserts.push({ table, values });
        h.order.push("insert");
        return chain;
      };
      chain.onConflictDoNothing = () => chain;
      chain.returning = () => next(h.insertQueue);
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (
        resolve: (v: unknown) => unknown,
        reject: (e: unknown) => unknown
      ) => next(h.insertQueue).then(resolve, reject);
      return chain;
    }),
    update: vi.fn((table: unknown) => {
      const chain: Record<string, unknown> = {};
      chain.set = (set: unknown) => {
        h.updates.push({ table, set });
        return chain;
      };
      chain.where = (w: unknown) => {
        h.updateWheres.push(w);
        return chain;
      };
      chain.returning = () => next(h.updateQueue);
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        next(h.updateQueue).then(resolve);
      return chain;
    }),
    delete: vi.fn((table: unknown) => {
      const chain: Record<string, unknown> = {};
      chain.where = (where: unknown) => {
        h.deletes.push({ table, where });
        h.order.push("delete");
        return chain;
      };
      chain.returning = () => next(h.deleteQueue);
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        next(h.deleteQueue).then(resolve);
      return chain;
    }),
    // The transaction runs its callback on this same mock, so the queued
    // results and the recorded order cover work inside and outside it.
    execute: vi.fn(async (query: unknown) => {
      h.order.push("lock");
      h.locks.push(query);
      return [];
    }),
    transaction: vi.fn(async function (
      this: unknown,
      fn: (tx: unknown) => Promise<unknown>
    ) {
      h.order.push("begin");
      return await fn(this);
    }),
  },
}));

import { db } from "@/lib/db";
import {
  addExternalLink,
  EXTERNAL_LINK_REF_ERROR,
  linkTasks,
  loadLinkSummaries,
  loadTaskLinks,
  removeExternalLink,
  unlinkTasks,
  updateExternalLink,
  upsertExternalLinkRow,
} from "@/lib/services/task-link-service";
import { githubWriter } from "@/lib/services/system-writer";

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

const agentActor = () =>
  actor({
    agent: {
      id: "ag1",
      name: "Bot",
      image: null,
      workspaceId: "ws-1",
      grants: { "sp-1": "edit", "sp-2": "edit" },
    },
  });

const PATH_1 = ["/ws-1/sp-1/list/l1"];
const PATH_2 = ["/ws-1/sp-2/list/l2"];

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.selectWheres.length = 0;
  h.inserts.length = 0;
  h.insertQueue.length = 0;
  h.updates.length = 0;
  h.updateWheres.length = 0;
  h.updateQueue.length = 0;
  h.deletes.length = 0;
  h.deleteQueue.length = 0;
  h.order.length = 0;
  h.locks.length = 0;
  h.selectOrders.length = 0;
  h.perms = { "sp-1": "edit", "sp-2": "edit" };
  h.hidden = [];
  h.accessible = { "ws-1": ["sp-1", "sp-2"] };
  h.memberships = { "ws-1": { role: "MEMBER", status: "ACTIVE" } };
  h.ctxs = {
    t1: ctx(),
    t2: ctx({
      taskId: "t2",
      spaceId: "sp-2",
      listId: "l2",
      title: "Task B",
    }),
  };
  h.wouldCreateCycle.mockResolvedValue(false);
});

// The target's task number, read once for the activity row after a change.
const targetNumber = (n = 7) => [{ seqNumber: n }];

describe("linkTasks: checks", () => {
  it("read-only tokens are refused before anything is resolved", async () => {
    const res = await linkTasks(actor({ scope: "read" }), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "relates_to",
    });
    expect(res).toEqual({ error: "This token is read-only." });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("says Task not found for a task that can't be resolved", async () => {
    h.ctxs.t1 = null;
    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ error: "Task not found" });
  });

  it("needs Edit on the task", async () => {
    h.perms = { "sp-1": "view", "sp-2": "edit" };
    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ error: "Forbidden" });
    expect(h.inserts).toHaveLength(0);
  });

  it("refuses a task linked to itself", async () => {
    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t1",
        type: "relates_to",
      })
    ).toEqual({ error: LINK_SELF_ERROR });
  });

  it("an invisible target reads Target task not found", async () => {
    h.hidden = ["sp-2"];
    h.ctxs.t2 = ctx({ taskId: "t2", spaceId: "sp-2", workspaceId: "ws-2" });
    // Visibility is checked before the workspace, so a task in a project the
    // actor can't open reads the same whichever workspace it is in.
    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ error: LINK_TARGET_NOT_FOUND });
    h.ctxs.t2 = null;
    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ error: LINK_TARGET_NOT_FOUND });
    expect(h.inserts).toHaveLength(0);
  });

  it("a target in another workspace is refused after the visibility check", async () => {
    h.ctxs.t2 = ctx({ taskId: "t2", spaceId: "sp-9", workspaceId: "ws-2" });
    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "blocked_by",
      })
    ).toEqual({ error: LINK_CROSS_WORKSPACE_ERROR });
    expect(h.inserts).toHaveLength(0);
  });
});

describe("linkTasks: blockers", () => {
  it("blocked_by writes a task_dependency row and logs dependency_added", async () => {
    h.selectQueue.push([]); // no existing dependency
    h.insertQueue.push([{ id: "d1" }]);

    const res = await linkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "blocked_by",
    });

    expect(res).toEqual({ ok: true, changed: true });
    expect(h.wouldCreateCycle).toHaveBeenCalledWith("t1", "t2");
    expect(h.inserts).toHaveLength(1);
    expect(h.inserts[0].table).toBe(taskDependency);
    expect(h.inserts[0].values).toMatchObject({
      taskId: "t1",
      dependsOnTaskId: "t2",
      type: "BLOCKED_BY",
    });
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    // t2 is in another project: its title stays out of t1's feed.
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "dependency_added",
      { dependsOnTaskId: "t2", source: "mcp" }
    );
    // One refresh per task, each with its own task id and paths.
    expect(h.refreshWorkspace.mock.calls).toEqual([
      ["ws-1", PATH_1, { taskId: "t1" }],
      ["ws-1", PATH_2, { taskId: "t2" }],
    ]);
  });

  it("a blocker in the same project is named in the activity row", async () => {
    h.ctxs.t2 = ctx({ taskId: "t2", title: "Task B" });
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "d1" }]);

    await linkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "blocked_by",
    });

    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "dependency_added",
      {
        dependsOnTaskId: "t2",
        depends_on_task_title: "Task B",
        source: "mcp",
      }
    );
  });

  it("a web actor's activity row carries no source", async () => {
    h.ctxs.t2 = ctx({ taskId: "t2", title: "Task B" });
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "d1" }]);

    await linkTasks(actor({ source: "web", tokenId: undefined }), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "blocked_by",
    });

    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "dependency_added",
      { dependsOnTaskId: "t2", depends_on_task_title: "Task B" }
    );
  });

  it("blocks writes the row the other way and logs on the blocked task", async () => {
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "d1" }]);

    const res = await linkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "blocks",
    });

    expect(res).toEqual({ ok: true, changed: true });
    expect(h.wouldCreateCycle).toHaveBeenCalledWith("t2", "t1");
    expect(h.inserts[0].values).toMatchObject({
      taskId: "t2",
      dependsOnTaskId: "t1",
    });
    // The row is on t2's feed, and t1 is in another project: no title.
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t2",
      "u1",
      "dependency_added",
      { dependsOnTaskId: "t1", source: "mcp" }
    );
  });

  it("blocks names the blocker when both tasks are in one project", async () => {
    h.ctxs.t2 = ctx({ taskId: "t2", title: "Task B" });
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "d1" }]);

    await linkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "blocks",
    });

    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t2",
      "u1",
      "dependency_added",
      {
        dependsOnTaskId: "t1",
        depends_on_task_title: "Task A",
        source: "mcp",
      }
    );
  });

  it("blocks needs Edit on the target", async () => {
    h.perms = { "sp-1": "edit", "sp-2": "view" };

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "blocks",
      })
    ).toEqual({ error: "Forbidden" });
    expect(h.inserts).toHaveLength(0);

    // blocked_by changes only t1's own blockers, so View on the target is
    // enough there.
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "d1" }]);
    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "blocked_by",
      })
    ).toEqual({ ok: true, changed: true });
  });

  it("a cycle is refused", async () => {
    h.selectQueue.push([]);
    h.wouldCreateCycle.mockResolvedValue(true);

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "blocked_by",
      })
    ).toEqual({ error: LINK_CYCLE_ERROR });
    expect(LINK_CYCLE_ERROR).toBe(
      "Adding this dependency would create a circular reference"
    );
    expect(h.inserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("linking twice changes nothing", async () => {
    h.selectQueue.push([{ id: "d1" }]); // the dependency already exists

    const res = await linkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "blocked_by",
    });

    expect(res).toEqual({ ok: true, changed: false });
    expect(h.wouldCreateCycle).not.toHaveBeenCalled();
    expect(h.inserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a row that a parallel request wrote first is not an error", async () => {
    h.selectQueue.push([]);
    h.insertQueue.push([]); // ON CONFLICT DO NOTHING returned nothing

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "blocked_by",
      })
    ).toEqual({ ok: true, changed: false });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });
});

describe("linkTasks: relates_to", () => {
  it("relates_to is stored normalized and unlinks from either end", async () => {
    // t2 links to t1: the row is stored smaller id first. They are in two
    // projects, so the activity row names neither title nor number and the
    // task number is not even read.
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "l-1" }]);

    const res = await linkTasks(actor(), {
      taskId: "t2",
      targetTaskId: "t1",
      type: "relates_to",
    });

    expect(res).toEqual({ ok: true, changed: true });
    expect(h.inserts[0].table).toBe(taskLink);
    expect(h.inserts[0].values).toMatchObject({
      workspaceId: "ws-1",
      taskId: "t1",
      targetTaskId: "t2",
      kind: "relates_to",
      createdBy: "u1",
      createdByAgentId: null,
    });
    // The activity row is on the task the caller named.
    expect(h.writeActivityLog).toHaveBeenCalledWith("t2", "u1", "link_added", {
      kind: "relates_to",
      targetTaskId: "t1",
      source: "mcp",
    });

    // Unlinking from either end deletes the same normalized row.
    h.deleteQueue.push([{ id: "l-1" }], [{ id: "l-1" }]);
    expect(
      await unlinkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ ok: true, changed: true });
    expect(
      await unlinkTasks(actor(), {
        taskId: "t2",
        targetTaskId: "t1",
        type: "relates_to",
      })
    ).toEqual({ ok: true, changed: true });
    const [first, second] = h.deletes.map((d) => render(d.where));
    expect(first.params).toEqual(second.params);
    expect(first.params).toEqual(
      expect.arrayContaining(["t1", "t2", "relates_to"])
    );
  });

  it("linking twice changes nothing", async () => {
    h.selectQueue.push([
      { taskId: "t1", targetTaskId: "t2", kind: "relates_to" },
    ]);

    expect(
      await linkTasks(actor(), {
        taskId: "t2",
        targetTaskId: "t1",
        type: "relates_to",
      })
    ).toEqual({ ok: true, changed: false });
    expect(h.inserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("the 101st link is refused", async () => {
    const hundred = Array.from({ length: 100 }, (_, i) => ({
      taskId: "t1",
      targetTaskId: `x${i}`,
      kind: "relates_to",
    }));
    h.selectQueue.push(hundred);

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ error: LINK_LIMIT_ERROR });
    expect(LINK_LIMIT_ERROR).toBe("A task can have at most 100 links.");
    expect(h.inserts).toHaveLength(0);
  });

  it("the 100th link is allowed, and the limit also holds for the target's end", async () => {
    const rows = (task: string, n: number, asTarget = false) =>
      Array.from({ length: n }, (_, i) => ({
        taskId: asTarget ? `y${i}` : task,
        targetTaskId: asTarget ? task : `x${i}`,
        kind: "relates_to",
      }));
    h.selectQueue.push(rows("t1", 99));
    h.insertQueue.push([{ id: "l-1" }]);
    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ ok: true, changed: true });

    // 100 links arriving at the target (as its target end) refuse a new one.
    h.selectQueue.push(rows("t2", 100, true));
    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ error: LINK_LIMIT_ERROR });
  });
});

describe("linkTasks: duplicate_of", () => {
  it("duplicate_of stores the duplicate first and logs link_added", async () => {
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "l-1" }]);

    expect(
      await linkTasks(actor(), {
        taskId: "t2",
        targetTaskId: "t1",
        type: "duplicate_of",
      })
    ).toEqual({ ok: true, changed: true });
    // Not normalized: the direction is the meaning.
    expect(h.inserts[0].values).toMatchObject({
      taskId: "t2",
      targetTaskId: "t1",
      kind: "duplicate_of",
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t2",
      "u1",
      "link_added",
      expect.objectContaining({ kind: "duplicate_of", targetTaskId: "t1" })
    );
  });

  it("a link names the other task when both are in one project", async () => {
    h.ctxs.t2 = ctx({ taskId: "t2", title: "Task B" });
    h.selectQueue.push([], targetNumber(9));
    h.insertQueue.push([{ id: "l-1" }]);

    await linkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "duplicate_of",
    });

    expect(h.writeActivityLog).toHaveBeenCalledWith("t1", "u1", "link_added", {
      kind: "duplicate_of",
      targetTaskId: "t2",
      target_title: "Task B",
      target_number: 9,
      source: "mcp",
    });
  });

  it("a link to a task in another project names neither title nor number", async () => {
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "l-1" }]);

    await linkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "duplicate_of",
    });

    const [, , , meta] = h.writeActivityLog.mock.calls[0];
    expect(meta).toEqual({
      kind: "duplicate_of",
      targetTaskId: "t2",
      source: "mcp",
    });
  });

  it("duplicate_of to a second target is refused", async () => {
    h.selectQueue.push([
      { taskId: "t1", targetTaskId: "t9", kind: "duplicate_of" },
    ]);

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).toEqual({ error: DUPLICATE_ALREADY_ERROR });
    expect(h.inserts).toHaveLength(0);
  });

  it("duplicate_of to the same target again changes nothing", async () => {
    h.selectQueue.push([
      { taskId: "t1", targetTaskId: "t2", kind: "duplicate_of" },
    ]);

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).toEqual({ ok: true, changed: false });
    expect(h.inserts).toHaveLength(0);
  });

  it("duplicate_of to a duplicate is refused", async () => {
    h.selectQueue.push([
      { taskId: "t2", targetTaskId: "t9", kind: "duplicate_of" },
    ]);

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).toEqual({ error: DUPLICATE_CHAIN_ERROR });
    expect(h.inserts).toHaveLength(0);
  });

  it("a task that has duplicates of its own can't be marked as a duplicate", async () => {
    // t3 is already marked as a duplicate of t1; t1 can't become one.
    h.selectQueue.push([
      { taskId: "t3", targetTaskId: "t1", kind: "duplicate_of" },
    ]);

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).toEqual({ error: DUPLICATE_HAS_DUPLICATES_ERROR });
    expect(DUPLICATE_HAS_DUPLICATES_ERROR).toBe(
      "This task has duplicates of its own, so it can't be marked as a duplicate."
    );
    expect(h.inserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a relates_to link doesn't count as having duplicates", async () => {
    h.selectQueue.push([
      { taskId: "t1", targetTaskId: "t3", kind: "relates_to" },
    ]);
    h.insertQueue.push([{ id: "l-1" }]);

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).toEqual({ ok: true, changed: true });
  });

  describe("links whose other end is in the Trash count as absent", () => {
    // `trashed` is true when either end of the row is in the Trash. Both ends
    // of the new link are live, so that is the end outside the pair.
    it("a trashed original no longer blocks a new one, and its row is deleted first", async () => {
      h.selectQueue.push([
        {
          id: "old-link",
          taskId: "t1",
          targetTaskId: "t9",
          kind: "duplicate_of",
          trashed: true,
        },
      ]);
      h.insertQueue.push([{ id: "l-1" }]);

      expect(
        await linkTasks(actor(), {
          taskId: "t1",
          targetTaskId: "t2",
          type: "duplicate_of",
        })
      ).toEqual({ ok: true, changed: true });

      expect(h.deletes).toHaveLength(1);
      expect(h.deletes[0].table).toBe(taskLink);
      expect(render(h.deletes[0].where).params).toEqual(["old-link"]);
      // The partial unique index would raise on the insert otherwise.
      expect(h.order.indexOf("delete")).toBeGreaterThan(-1);
      expect(h.order.indexOf("delete")).toBeLessThan(h.order.indexOf("insert"));
      expect(h.inserts[0].values).toMatchObject({
        taskId: "t1",
        targetTaskId: "t2",
        kind: "duplicate_of",
      });
    });

    it("a live original still refuses a second one and deletes nothing", async () => {
      h.selectQueue.push([
        {
          id: "old-link",
          taskId: "t1",
          targetTaskId: "t9",
          kind: "duplicate_of",
          trashed: false,
        },
      ]);

      expect(
        await linkTasks(actor(), {
          taskId: "t1",
          targetTaskId: "t2",
          type: "duplicate_of",
        })
      ).toEqual({ error: DUPLICATE_ALREADY_ERROR });
      expect(h.deletes).toHaveLength(0);
    });

    it("a trashed original of the target is not a chain", async () => {
      // t2 was marked a duplicate of t9, which is now in the Trash.
      h.selectQueue.push([
        {
          id: "x",
          taskId: "t2",
          targetTaskId: "t9",
          kind: "duplicate_of",
          trashed: true,
        },
      ]);
      h.insertQueue.push([{ id: "l-1" }]);

      expect(
        await linkTasks(actor(), {
          taskId: "t1",
          targetTaskId: "t2",
          type: "duplicate_of",
        })
      ).toEqual({ ok: true, changed: true });
      // Rows that are not the caller's own are left alone.
      expect(h.deletes).toHaveLength(0);
    });

    it("a trashed duplicate of this task doesn't count as a duplicate of it", async () => {
      // t3 was a duplicate of t1 and is now in the Trash.
      h.selectQueue.push([
        {
          id: "x",
          taskId: "t3",
          targetTaskId: "t1",
          kind: "duplicate_of",
          trashed: true,
        },
      ]);
      h.insertQueue.push([{ id: "l-1" }]);

      expect(
        await linkTasks(actor(), {
          taskId: "t1",
          targetTaskId: "t2",
          type: "duplicate_of",
        })
      ).toEqual({ ok: true, changed: true });
    });

    it("trashed links don't count toward the 100-link cap", async () => {
      const rows = Array.from({ length: 100 }, (_, i) => ({
        id: `r${i}`,
        taskId: "t1",
        targetTaskId: `x${i}`,
        kind: "relates_to",
        // The last two other ends are in the Trash: 98 live links.
        trashed: i >= 98,
      }));
      h.selectQueue.push(rows);
      h.insertQueue.push([{ id: "l-1" }]);

      expect(
        await linkTasks(actor(), {
          taskId: "t1",
          targetTaskId: "t2",
          type: "relates_to",
        })
      ).toEqual({ ok: true, changed: true });
    });

    it("the cap still holds with 100 live links beside trashed ones", async () => {
      const live = Array.from({ length: 100 }, (_, i) => ({
        id: `r${i}`,
        taskId: "t1",
        targetTaskId: `x${i}`,
        kind: "relates_to",
        trashed: false,
      }));
      h.selectQueue.push([
        ...live,
        {
          id: "gone",
          taskId: "t1",
          targetTaskId: "tz",
          kind: "relates_to",
          trashed: true,
        },
      ]);

      expect(
        await linkTasks(actor(), {
          taskId: "t1",
          targetTaskId: "t2",
          type: "relates_to",
        })
      ).toEqual({ error: LINK_LIMIT_ERROR });
    });
  });

  it("a unique violation from a parallel request reads as already marked", async () => {
    const violation = Object.assign(new Error("duplicate key"), {
      code: "23505",
    });
    h.selectQueue.push([]);
    h.insertQueue.push(new Error("Failed query", { cause: violation }));
    // The re-read finds the other request's row, which names another target.
    h.selectQueue.push([{ targetTaskId: "t9" }]);

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).toEqual({ error: DUPLICATE_ALREADY_ERROR });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a unique violation from a retry of the same link changes nothing", async () => {
    const violation = Object.assign(new Error("duplicate key"), {
      code: "23505",
    });
    h.selectQueue.push([], [{ targetTaskId: "t2" }]);
    h.insertQueue.push(new Error("Failed query", { cause: violation }));

    expect(
      await linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).toEqual({ ok: true, changed: false });
  });

  it("any other insert error is thrown", async () => {
    h.selectQueue.push([]);
    h.insertQueue.push(new Error("connection lost"));

    await expect(
      linkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).rejects.toThrow("connection lost");
  });
});

describe("adds serialize per task", () => {
  const lockedIds = () =>
    h.locks.map((q) => {
      const rendered = render(q);
      expect(rendered.sql).toContain("pg_advisory_xact_lock(hashtext(");
      return rendered.params[0];
    });

  it("a link locks both tasks, in id order, before it counts", async () => {
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "l-1" }]);

    // The caller names t2 first; the locks still go t1 then t2.
    await linkTasks(actor(), {
      taskId: "t2",
      targetTaskId: "t1",
      type: "relates_to",
    });

    expect(lockedIds()).toEqual(["t1", "t2"]);
    // begin, both locks, then the count (select), then the insert.
    expect(h.order.slice(0, 5)).toEqual([
      "begin",
      "lock",
      "lock",
      "select",
      "insert",
    ]);
  });

  it("an external link locks its task before it looks up and counts", async () => {
    h.selectQueue.push([], [{ n: 0 }]);
    h.insertQueue.push([{ id: "e1" }]);

    await addExternalLink(actor(), "t1", { url: "https://example.com/a" });

    expect(lockedIds()).toEqual(["t1"]);
    expect(h.order).toEqual(["begin", "lock", "select", "select", "insert"]);
  });

  it("the lock is a transaction lock, so a refusal releases it with the rollback", async () => {
    h.selectQueue.push([], [{ n: 50 }]);

    expect(
      await addExternalLink(actor(), "t1", { url: "https://example.com/a" })
    ).toEqual({ error: EXTERNAL_LINK_LIMIT_ERROR });
    expect(render(h.locks[0]).sql).toContain("pg_advisory_xact_lock");
    expect(h.order).not.toContain("insert");
  });

  it("a dependency link takes no lock", async () => {
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "d1" }]);
    await linkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "blocked_by",
    });
    expect(h.locks).toHaveLength(0);
  });
});

describe("unlinkTasks", () => {
  it("a blocker unlink deletes the dependency row and logs dependency_removed", async () => {
    h.deleteQueue.push([{ id: "d1" }]);

    expect(
      await unlinkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "blocked_by",
      })
    ).toEqual({ ok: true, changed: true });
    expect(h.deletes[0].table).toBe(taskDependency);
    expect(render(h.deletes[0].where).params).toEqual(["t1", "t2"]);
    // t2 is in another project: its title stays out of t1's feed.
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "dependency_removed",
      { dependsOnTaskId: "t2", source: "mcp" }
    );
  });

  it("a blocker unlink names the blocker when both tasks are in one project", async () => {
    h.ctxs.t2 = ctx({ taskId: "t2", title: "Task B" });
    h.deleteQueue.push([{ id: "d1" }]);

    await unlinkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "blocked_by",
    });

    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "dependency_removed",
      {
        dependsOnTaskId: "t2",
        depends_on_task_title: "Task B",
        source: "mcp",
      }
    );
  });

  it("a link unlink names the target only inside one project", async () => {
    h.deleteQueue.push([{ id: "l-1" }], [{ id: "l-2" }]);

    // t2 is in another project: no title, no number, and no number lookup.
    await unlinkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "relates_to",
    });
    expect(h.writeActivityLog).toHaveBeenLastCalledWith(
      "t1",
      "u1",
      "link_removed",
      { kind: "relates_to", targetTaskId: "t2", source: "mcp" }
    );
    expect(db.select).not.toHaveBeenCalled();

    h.ctxs.t2 = ctx({ taskId: "t2", title: "Task B" });
    h.selectQueue.push(targetNumber(6));
    await unlinkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "relates_to",
    });
    expect(h.writeActivityLog).toHaveBeenLastCalledWith(
      "t1",
      "u1",
      "link_removed",
      {
        kind: "relates_to",
        targetTaskId: "t2",
        target_title: "Task B",
        target_number: 6,
        source: "mcp",
      }
    );
  });

  it("blocks reverses the pair and needs Edit on the target", async () => {
    h.perms = { "sp-1": "edit", "sp-2": "view" };
    expect(
      await unlinkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "blocks",
      })
    ).toEqual({ error: "Forbidden" });
    expect(h.deletes).toHaveLength(0);

    h.perms = { "sp-1": "edit", "sp-2": "edit" };
    h.deleteQueue.push([{ id: "d1" }]);
    await unlinkTasks(actor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "blocks",
    });
    expect(render(h.deletes[0].where).params).toEqual(["t2", "t1"]);
  });

  it("changed is false when no row matched", async () => {
    h.deleteQueue.push([]);

    expect(
      await unlinkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).toEqual({ ok: true, changed: false });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("an invisible target can still be unlinked by id, without naming it in the log", async () => {
    h.hidden = ["sp-2"];
    h.deleteQueue.push([{ id: "l-1" }]);

    expect(
      await unlinkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ ok: true, changed: true });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "link_removed",
      {
        kind: "relates_to",
        targetTaskId: "t2",
        source: "mcp",
      }
    );
    // Only the task the actor can see is refreshed.
    expect(h.refreshWorkspace.mock.calls).toEqual([
      ["ws-1", PATH_1, { taskId: "t1" }],
    ]);
  });

  it("a trashed or unknown target can still be unlinked for the row kinds that need no Edit on it", async () => {
    h.ctxs.t2 = null;
    h.deleteQueue.push([{ id: "l-1" }]);
    expect(
      await unlinkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "duplicate_of",
      })
    ).toEqual({ ok: true, changed: true });
  });

  it("blocks with a target that can't be seen reads Target task not found", async () => {
    h.hidden = ["sp-2"];
    expect(
      await unlinkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "blocks",
      })
    ).toEqual({ error: LINK_TARGET_NOT_FOUND });
    expect(h.deletes).toHaveLength(0);
  });

  it("is refused for a read-only token and without Edit", async () => {
    expect(
      await unlinkTasks(actor({ scope: "read" }), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ error: "This token is read-only." });
    h.perms = { "sp-1": "view" };
    expect(
      await unlinkTasks(actor(), {
        taskId: "t1",
        targetTaskId: "t2",
        type: "relates_to",
      })
    ).toEqual({ error: "Forbidden" });
    expect(h.deletes).toHaveLength(0);
  });
});

describe("agent writes", () => {
  it("agent writes stamp createdByAgentId and the activity agentId", async () => {
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "l-1" }]);

    await linkTasks(agentActor(), {
      taskId: "t1",
      targetTaskId: "t2",
      type: "relates_to",
    });

    expect(h.inserts[0].values).toMatchObject({
      createdBy: "u1",
      createdByAgentId: "ag1",
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "link_added",
      expect.objectContaining({ source: "mcp", agentId: "ag1" })
    );

    // External links carry the agent too.
    h.insertQueue.push([{ id: "e1" }]);
    h.selectQueue.push([], [{ n: 0 }]);
    await addExternalLink(agentActor(), "t1", {
      url: "https://example.com/a",
    });
    expect(h.inserts[1].table).toBe(taskExternalLink);
    expect(h.inserts[1].values).toMatchObject({ createdByAgentId: "ag1" });
    expect(h.writeActivityLog).toHaveBeenLastCalledWith(
      "t1",
      "u1",
      "external_link_added",
      expect.objectContaining({ agentId: "ag1" })
    );
  });

  it("a session's id is the agent id", async () => {
    h.selectQueue.push([]);
    h.insertQueue.push([{ id: "l-1" }]);

    await linkTasks(
      actor({
        session: {
          id: "se1",
          name: "S",
          label: null,
          parentAgentId: null,
          hasWritten: false,
        },
      }),
      { taskId: "t1", targetTaskId: "t2", type: "relates_to" }
    );

    expect(h.inserts[0].values).toMatchObject({ createdByAgentId: "se1" });
  });
});

describe("addExternalLink", () => {
  const stored = (over: Record<string, unknown> = {}) => ({
    id: "e1",
    kind: "pull_request",
    url: "https://github.com/o/r/pull/12",
    title: null,
    state: null,
    provider: "github",
    externalId: "o/r#12",
    createdAt: new Date("2026-12-01T10:00:00Z"),
    ...over,
  });

  it("addExternalLink infers a GitHub PR and upserts by url", async () => {
    h.selectQueue.push([], [{ n: 3 }]); // no row with that url; 3 links so far
    h.insertQueue.push([stored({ title: "Fix it" })]);

    const res = await addExternalLink(actor(), "t1", {
      url: "https://github.com/o/r/pull/12/files#diff",
      title: "  Fix it ",
      state: "open",
    });

    expect(res).toMatchObject({
      ok: true,
      created: true,
      link: {
        id: expect.any(String),
        kind: "pull_request",
        url: "https://github.com/o/r/pull/12",
        title: "Fix it",
        state: "open",
        provider: "github",
        label: "o/r#12",
      },
    });
    expect(h.inserts[0].table).toBe(taskExternalLink);
    expect(h.inserts[0].values).toMatchObject({
      workspaceId: "ws-1",
      taskId: "t1",
      kind: "pull_request",
      url: "https://github.com/o/r/pull/12",
      title: "Fix it",
      state: "open",
      provider: "github",
      externalId: "o/r#12",
      createdBy: "u1",
      createdByAgentId: null,
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "external_link_added",
      {
        kind: "pull_request",
        url: "https://github.com/o/r/pull/12",
        label: "o/r#12",
        source: "mcp",
      }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", PATH_1, {
      taskId: "t1",
    });
  });

  it("the same url again updates the fields that differ and says created: false", async () => {
    h.selectQueue.push([stored({ state: "open" })]);
    h.updateQueue.push([]);

    const res = await addExternalLink(actor(), "t1", {
      url: "https://github.com/o/r/pull/12/",
      state: "merged",
      title: "Done",
    });

    expect(res).toMatchObject({
      ok: true,
      created: false,
      link: { id: "e1", state: "merged", title: "Done" },
    });
    expect(h.inserts).toHaveLength(0);
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].set).toMatchObject({
      state: "merged",
      title: "Done",
      updatedAt: expect.any(Date),
    });
    expect(h.updates[0].set).not.toHaveProperty("url");
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "external_link_updated",
      expect.objectContaining({ kind: "pull_request", label: "o/r#12" })
    );
  });

  it("the same url with nothing different writes and logs nothing", async () => {
    h.selectQueue.push([stored({ state: "open", title: "Fix" })]);

    const res = await addExternalLink(actor(), "t1", {
      url: "https://github.com/o/r/pull/12",
      state: "open",
      title: "Fix",
    });

    expect(res).toMatchObject({ ok: true, created: false });
    expect(h.updates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("matches the lookup on the url or the provider's own key, so a case variant is one link", async () => {
    h.selectQueue.push([
      stored({
        url: "https://github.com/acme/web/pull/12",
        externalId: "acme/web#12",
      }),
    ]);

    const res = await addExternalLink(actor(), "t1", {
      url: "https://github.com/Acme/Web/pull/12",
    });

    expect(res).toMatchObject({
      ok: true,
      created: false,
      link: { url: "https://github.com/acme/web/pull/12" },
    });
    expect(h.inserts).toHaveLength(0);
    const where = render(h.selectWheres[0]);
    expect(where.params).toEqual(
      expect.arrayContaining([
        "t1",
        "https://github.com/Acme/Web/pull/12",
        "acme/web#12",
      ])
    );
  });

  it("leaves a given kind and clears the state when the kind leaves pull_request", async () => {
    h.selectQueue.push([stored({ state: "open" })]);

    const res = await addExternalLink(actor(), "t1", {
      url: "https://github.com/o/r/pull/12",
      kind: "url",
    });

    expect(res).toMatchObject({ ok: true, link: { kind: "url", state: null } });
    expect(h.updates[0].set).toMatchObject({ kind: "url", state: null });
  });

  it("state on a branch link is refused", async () => {
    const res = await addExternalLink(actor(), "t1", {
      url: "https://github.com/o/r/tree/feat/x",
      state: "open",
    });

    expect(res).toEqual({ error: PR_STATE_KIND_ERROR });
    expect(h.inserts).toHaveLength(0);
    expect(db.select).not.toHaveBeenCalled();
  });

  it("refuses a url that is not plain http or https", async () => {
    expect(
      await addExternalLink(actor(), "t1", { url: "javascript:alert(1)" })
    ).toEqual({ error: EXTERNAL_URL_ERROR });
  });

  it("the 51st external link is refused", async () => {
    h.selectQueue.push([], [{ n: 50 }]);

    expect(
      await addExternalLink(actor(), "t1", { url: "https://example.com/a" })
    ).toEqual({ error: EXTERNAL_LINK_LIMIT_ERROR });
    expect(h.inserts).toHaveLength(0);
  });

  it("a parallel request that added the same url first leaves one link", async () => {
    h.selectQueue.push([], [{ n: 0 }], [stored()]);
    h.insertQueue.push([]); // ON CONFLICT DO NOTHING returned nothing

    const res = await addExternalLink(actor(), "t1", {
      url: "https://github.com/o/r/pull/12",
    });

    expect(res).toMatchObject({
      ok: true,
      created: false,
      link: { id: "e1" },
    });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("orders the lookup by age so the same row always wins", async () => {
    h.selectQueue.push([stored()]);

    await addExternalLink(actor(), "t1", {
      url: "https://github.com/o/r/pull/12",
    });

    expect(h.selectOrders[0].map((o) => render(o).sql)).toEqual([
      `"task_external_link"."created_at" asc`,
      `"task_external_link"."id" asc`,
    ]);
  });

  it("a conflict on the provider key re-reads the row that holds it", async () => {
    // Another writer added the same pull request under a different spelling
    // between the lookup and the insert: the unique index on (task, key)
    // refuses the insert, and the add returns that row.
    const winner = stored({ url: "https://github.com/acme/web/pull/12" });
    h.selectQueue.push([], [{ n: 0 }], [winner]);
    h.insertQueue.push([]);

    const res = await addExternalLink(actor(), "t1", {
      url: "https://github.com/Acme/Web/pull/12",
    });

    expect(res).toMatchObject({
      ok: true,
      created: false,
      link: { id: "e1", url: "https://github.com/acme/web/pull/12" },
    });
    // The re-read looks the row up the way the first lookup did.
    const reread = render(h.selectWheres[2]);
    expect(reread.params).toEqual(
      expect.arrayContaining([
        "t1",
        "https://github.com/Acme/Web/pull/12",
        "acme/web#12",
      ])
    );
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a title of 200 characters is accepted and 201 is refused", async () => {
    h.selectQueue.push([], [{ n: 0 }]);
    h.insertQueue.push([{ id: "e1" }]);
    expect(
      await addExternalLink(actor(), "t1", {
        url: "https://example.com/a",
        title: ` ${"x".repeat(200)} `,
      })
    ).toMatchObject({ ok: true, created: true });

    expect(
      await addExternalLink(actor(), "t1", {
        url: "https://example.com/b",
        title: "x".repeat(201),
      })
    ).toEqual({ error: EXTERNAL_TITLE_ERROR });
    expect(EXTERNAL_TITLE_ERROR).toBe("title must be at most 200 characters.");
    expect(h.inserts).toHaveLength(1);
  });

  it("an empty title is stored as null", async () => {
    h.selectQueue.push([], [{ n: 0 }]);
    h.insertQueue.push([stored({ kind: "url", url: "https://example.com/a" })]);

    await addExternalLink(actor(), "t1", {
      url: "https://example.com/a",
      title: "   ",
    });

    expect(h.inserts[0].values).toMatchObject({ title: null, kind: "url" });
  });

  it("needs Edit and a write token", async () => {
    expect(
      await addExternalLink(actor({ scope: "read" }), "t1", {
        url: "https://example.com/a",
      })
    ).toEqual({ error: "This token is read-only." });
    h.perms = { "sp-1": "view" };
    expect(
      await addExternalLink(actor(), "t1", { url: "https://example.com/a" })
    ).toEqual({ error: "Forbidden" });
    h.ctxs.t1 = null;
    expect(
      await addExternalLink(actor(), "t1", { url: "https://example.com/a" })
    ).toEqual({ error: "Task not found" });
    expect(h.inserts).toHaveLength(0);
  });
});

// The system path: the GitHub webhook links a pull request or a branch to a
// card. No Actor and no permission check; the binding authorized it, so every
// query is scoped by the workspace the caller names.
describe("upsertExternalLinkRow", () => {
  const stored = (over: Record<string, unknown> = {}) => ({
    id: "e1",
    kind: "pull_request",
    url: "https://github.com/o/r/pull/12",
    title: null,
    state: null,
    provider: "github",
    externalId: "o/r#12",
    createdAt: new Date("2026-12-01T10:00:00Z"),
    ...over,
  });
  const input = (over: Record<string, unknown> = {}) => ({
    taskId: "t1",
    workspaceId: "ws-1",
    kind: "pull_request" as const,
    url: "https://github.com/o/r/pull/12",
    externalId: "o/r#12",
    title: "Fix it" as string | null,
    state: "open" as "open" | "draft" | "merged" | "closed" | null,
    provider: "github" as const,
    ...over,
  });
  const writer = () => githubWriter("d-1");

  it("adds a link and logs external_link_added as system:github with the delivery", async () => {
    h.selectQueue.push([], [{ n: 3 }]);
    h.insertQueue.push([{ id: "e-new", createdAt: new Date() }]);

    const res = await upsertExternalLinkRow(input(), writer());

    expect(res).toEqual({
      created: true,
      changed: true,
      skipped: false,
      stateKept: false,
    });
    expect(h.inserts[0].table).toBe(taskExternalLink);
    expect(h.inserts[0].values).toMatchObject({
      workspaceId: "ws-1",
      taskId: "t1",
      kind: "pull_request",
      url: "https://github.com/o/r/pull/12",
      title: "Fix it",
      state: "open",
      provider: "github",
      externalId: "o/r#12",
      createdBy: "system:github",
      createdByAgentId: null,
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "system:github",
      "external_link_added",
      {
        kind: "pull_request",
        url: "https://github.com/o/r/pull/12",
        label: "o/r#12",
        source: "github",
        delivery: "d-1",
      }
    );
  });

  it("does not refresh: the effects module refreshes once per changed task", async () => {
    h.selectQueue.push([], [{ n: 0 }]);
    h.insertQueue.push([{ id: "e-new", createdAt: new Date() }]);
    await upsertExternalLinkRow(input(), writer());
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("takes the task's lock before it looks up and counts, like every add to a task", async () => {
    h.selectQueue.push([], [{ n: 0 }]);
    h.insertQueue.push([{ id: "e-new", createdAt: new Date() }]);
    await upsertExternalLinkRow(input(), writer());
    expect(h.order.slice(0, 4)).toEqual(["begin", "lock", "select", "select"]);
  });

  it("scopes the lookups and the update by the workspace", async () => {
    h.selectQueue.push([stored()]);
    h.updateQueue.push([]);
    await upsertExternalLinkRow(input({ state: "merged" }), writer());

    const lookup = render(h.selectWheres[0]);
    expect(lookup.sql).toContain('"task_external_link"."workspace_id" =');
    expect(lookup.params).toEqual(expect.arrayContaining(["t1", "ws-1"]));
    const update = render(h.updateWheres[0]);
    expect(update.sql).toContain('"task_external_link"."workspace_id" =');
    expect(update.params).toEqual(expect.arrayContaining(["e1", "ws-1"]));
  });

  it("a link a person added (same external_id) is updated, not duplicated", async () => {
    // The person typed the URL in another case; the provider key is the same.
    h.selectQueue.push([
      stored({ url: "https://github.com/O/R/pull/12", title: "mine" }),
    ]);
    h.updateQueue.push([]);

    const res = await upsertExternalLinkRow(
      input({ state: "merged", title: "Fix it" }),
      writer()
    );

    expect(res).toEqual({
      created: false,
      changed: true,
      skipped: false,
      stateKept: false,
    });
    expect(h.inserts).toHaveLength(0);
    expect(h.updates[0].set).toMatchObject({
      state: "merged",
      title: "Fix it",
    });
    expect(h.updates[0].set).not.toHaveProperty("url");
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "system:github",
      "external_link_updated",
      expect.objectContaining({ source: "github", delivery: "d-1" })
    );
    // The lookup matches on the url or the provider key.
    const lookup = render(h.selectWheres[0]);
    expect(lookup.params).toEqual(
      expect.arrayContaining(["https://github.com/o/r/pull/12", "o/r#12"])
    );
  });

  it("the same link with nothing different writes and logs nothing", async () => {
    h.selectQueue.push([stored({ state: "open", title: "Fix it" })]);
    const res = await upsertExternalLinkRow(input(), writer());
    expect(res).toEqual({
      created: false,
      changed: false,
      skipped: false,
      stateKept: false,
    });
    expect(h.updates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("the 51st link is skipped without error", async () => {
    h.selectQueue.push([], [{ n: 50 }]);
    const res = await upsertExternalLinkRow(input(), writer());
    expect(res).toEqual({
      created: false,
      changed: false,
      skipped: true,
      stateKept: false,
    });
    expect(h.inserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a parallel writer that added the same link first leaves one link and logs nothing", async () => {
    h.selectQueue.push([], [{ n: 0 }], [stored()]);
    h.insertQueue.push([]);
    const res = await upsertExternalLinkRow(input(), writer());
    expect(res).toEqual({
      created: false,
      changed: false,
      skipped: false,
      stateKept: false,
    });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a late open after a merge is a full no-op on the link: state, title and log", async () => {
    h.selectQueue.push([stored({ state: "merged", title: "Old" })]);

    const res = await upsertExternalLinkRow(
      input({ state: "open", title: "New", keepTerminalState: true }),
      writer()
    );

    expect(res).toEqual({
      created: false,
      changed: false,
      skipped: false,
      stateKept: true,
    });
    expect(h.updates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a late draft after a close is also dropped whole", async () => {
    h.selectQueue.push([stored({ state: "closed", title: "Fix it" })]);
    const res = await upsertExternalLinkRow(
      input({ state: "draft", title: "Other", keepTerminalState: true }),
      writer()
    );
    expect(res.stateKept).toBe(true);
    expect(res.changed).toBe(false);
    expect(h.updates).toHaveLength(0);
  });

  it("stateKept is false when nothing was dropped", async () => {
    h.selectQueue.push([stored({ state: "open", title: "Fix it" })]);
    const res = await upsertExternalLinkRow(
      input({ state: "open", keepTerminalState: true }),
      writer()
    );
    expect(res.stateKept).toBe(false);
  });

  it("a reopen is allowed to take a closed link back to open", async () => {
    h.selectQueue.push([stored({ state: "closed", title: "Fix it" })]);
    h.updateQueue.push([]);
    const res = await upsertExternalLinkRow(
      input({ state: "open", keepTerminalState: false }),
      writer()
    );
    expect(res.changed).toBe(true);
    expect(h.updates[0].set).toMatchObject({ state: "open" });
  });

  it("merged and closed still move forward when keepTerminalState is on", async () => {
    h.selectQueue.push([stored({ state: "open", title: "Fix it" })]);
    h.updateQueue.push([]);
    await upsertExternalLinkRow(
      input({ state: "merged", keepTerminalState: true }),
      writer()
    );
    expect(h.updates[0].set).toMatchObject({ state: "merged" });
  });

  it("a branch link carries no state", async () => {
    h.selectQueue.push([], [{ n: 0 }]);
    h.insertQueue.push([{ id: "e-new", createdAt: new Date() }]);
    await upsertExternalLinkRow(
      input({
        kind: "branch",
        url: "https://github.com/o/r/tree/kan-3-login",
        externalId: "o/r:kan-3-login",
        title: null,
        state: null,
      }),
      writer()
    );
    expect(h.inserts[0].values).toMatchObject({
      kind: "branch",
      state: null,
      externalId: "o/r:kan-3-login",
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "system:github",
      "external_link_added",
      expect.objectContaining({ kind: "branch", label: "o/r:kan-3-login" })
    );
  });
});

describe("updateExternalLink", () => {
  const row = {
    id: "e1",
    taskId: "t1",
    kind: "pull_request",
    url: "https://github.com/o/r/pull/12",
    title: null,
    state: "open",
    provider: "github",
    externalId: "o/r#12",
    createdAt: new Date("2026-12-01T10:00:00Z"),
  };

  it("updates the title and state and logs external_link_updated", async () => {
    h.selectQueue.push([row]);

    const res = await updateExternalLink(actor(), "e1", {
      state: "merged",
      title: " Shipped ",
    });

    expect(res).toMatchObject({
      ok: true,
      link: { id: "e1", state: "merged", title: "Shipped", label: "o/r#12" },
    });
    expect(h.updates[0].set).toMatchObject({
      state: "merged",
      title: "Shipped",
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "external_link_updated",
      expect.objectContaining({ kind: "pull_request" })
    );
  });

  it("null clears a title and a state", async () => {
    h.selectQueue.push([{ ...row, title: "T" }]);

    const res = await updateExternalLink(actor(), "e1", {
      title: null,
      state: null,
    });

    expect(res).toMatchObject({ ok: true, link: { title: null, state: null } });
    expect(h.updates[0].set).toMatchObject({ title: null, state: null });
  });

  it("a link that doesn't exist reads External link not found", async () => {
    h.selectQueue.push([]);
    expect(await updateExternalLink(actor(), "nope", { title: "x" })).toEqual({
      error: EXTERNAL_LINK_NOT_FOUND,
    });
    expect(EXTERNAL_LINK_NOT_FOUND).toBe("External link not found");
  });

  it("a link on a task the actor can't resolve also reads not found", async () => {
    h.selectQueue.push([row]);
    h.ctxs.t1 = null;
    expect(await updateExternalLink(actor(), "e1", { title: "x" })).toEqual({
      error: EXTERNAL_LINK_NOT_FOUND,
    });
  });

  it("needs Edit on the link's task", async () => {
    h.selectQueue.push([row]);
    h.perms = { "sp-1": "view" };
    expect(await updateExternalLink(actor(), "e1", { title: "x" })).toEqual({
      error: "Forbidden",
    });
    expect(h.updates).toHaveLength(0);
  });

  it("state on a link that is not a pull request is refused", async () => {
    h.selectQueue.push([{ ...row, kind: "branch", state: null }]);
    expect(await updateExternalLink(actor(), "e1", { state: "open" })).toEqual({
      error: PR_STATE_KIND_ERROR,
    });
    expect(h.updates).toHaveLength(0);
  });

  it("refuses a title over 200 characters", async () => {
    expect(
      await updateExternalLink(actor(), "e1", { title: "x".repeat(201) })
    ).toEqual({ error: EXTERNAL_TITLE_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(h.updates).toHaveLength(0);
  });

  it("a patch with nothing different writes nothing", async () => {
    h.selectQueue.push([row]);
    const res = await updateExternalLink(actor(), "e1", { state: "open" });
    expect(res).toMatchObject({ ok: true });
    expect(h.updates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("is refused for a read-only token", async () => {
    expect(
      await updateExternalLink(actor({ scope: "read" }), "e1", { title: "x" })
    ).toEqual({ error: "This token is read-only." });
    expect(db.select).not.toHaveBeenCalled();
  });
});

describe("removeExternalLink", () => {
  it("removeExternalLink matches only the task's own rows", async () => {
    h.deleteQueue.push([
      { id: "e1", kind: "pull_request", url: "https://github.com/o/r/pull/12" },
    ]);

    const res = await removeExternalLink(actor(), "t1", { linkId: "e1" });

    expect(res).toEqual({ ok: true, changed: true });
    expect(h.deletes[0].table).toBe(taskExternalLink);
    const where = render(h.deletes[0].where);
    expect(where.sql).toContain(`"task_external_link"."task_id" = $1`);
    expect(where.params).toEqual(["t1", "e1"]);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "external_link_removed",
      {
        kind: "pull_request",
        url: "https://github.com/o/r/pull/12",
        label: "o/r#12",
        source: "mcp",
      }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", PATH_1, {
      taskId: "t1",
    });
  });

  it("finds a link by any form of its url", async () => {
    h.deleteQueue.push([
      { id: "e1", kind: "pull_request", url: "https://github.com/o/r/pull/12" },
    ]);

    await removeExternalLink(actor(), "t1", {
      url: "https://github.com/o/r/pull/12/files",
    });

    // The url, or the provider's own key.
    expect(render(h.deletes[0].where).params).toEqual([
      "t1",
      "https://github.com/o/r/pull/12",
      "o/r#12",
    ]);
  });

  it("removes a link whose stored url differs only in case from the one given", async () => {
    h.deleteQueue.push([
      {
        id: "e1",
        kind: "pull_request",
        url: "https://github.com/Acme/Web/pull/12",
      },
    ]);

    const res = await removeExternalLink(actor(), "t1", {
      url: "https://github.com/acme/web/pull/12",
    });

    expect(res).toEqual({ ok: true, changed: true });
    const where = render(h.deletes[0].where);
    expect(where.sql).toContain(`"task_external_link"."external_id" = $3`);
    expect(where.params).toEqual([
      "t1",
      "https://github.com/acme/web/pull/12",
      "acme/web#12",
    ]);
  });

  it("a plain url is matched by url alone", async () => {
    h.deleteQueue.push([]);
    await removeExternalLink(actor(), "t1", { url: "https://example.com/a" });
    expect(render(h.deletes[0].where).params).toEqual([
      "t1",
      "https://example.com/a",
    ]);
  });

  it("changed is false when nothing matched", async () => {
    h.deleteQueue.push([]);
    expect(
      await removeExternalLink(actor(), "t1", { linkId: "other-tasks-link" })
    ).toEqual({ ok: true, changed: false });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("needs exactly one of linkId and url", async () => {
    expect(await removeExternalLink(actor(), "t1", {})).toEqual({
      error: EXTERNAL_LINK_REF_ERROR,
    });
    expect(
      await removeExternalLink(actor(), "t1", {
        linkId: "e1",
        url: "https://example.com",
      })
    ).toEqual({ error: EXTERNAL_LINK_REF_ERROR });
    expect(h.deletes).toHaveLength(0);
  });

  it("refuses a url that can't be one", async () => {
    expect(await removeExternalLink(actor(), "t1", { url: "nope" })).toEqual({
      error: EXTERNAL_URL_ERROR,
    });
  });

  it("needs Edit and a write token", async () => {
    expect(
      await removeExternalLink(actor({ scope: "read" }), "t1", {
        linkId: "e1",
      })
    ).toEqual({ error: "This token is read-only." });
    h.perms = { "sp-1": "view" };
    expect(await removeExternalLink(actor(), "t1", { linkId: "e1" })).toEqual({
      error: "Forbidden",
    });
    expect(h.deletes).toHaveLength(0);
  });
});

describe("loadTaskLinks", () => {
  const blocker = (taskId: string, seqNumber: number) => ({
    taskId,
    seqNumber,
    title: `Task ${taskId}`,
    statusName: "Open",
    statusColor: "#fff",
    statusType: "OPEN",
  });
  // A task_link row seen from the task being read: `taskId` is the other end,
  // `sourceId` the link's own task_id column.
  const linkRow = (over: Record<string, unknown>) => ({
    kind: "relates_to",
    sourceId: "t1",
    taskId: "x",
    seqNumber: 1,
    title: "Other",
    statusName: null,
    statusColor: null,
    statusType: null,
    projectId: "sp-1",
    projectName: "Alpha",
    ...over,
  });

  it("loadTaskLinks hides targets outside the viewer's projects and counts them", async () => {
    h.accessible = { "ws-1": ["sp-1"] };
    h.selectQueue.push(
      // Where each loaded blocker really lives (effective project).
      [
        { id: "b1", projectId: "sp-1", projectName: "Alpha" },
        { id: "b2", projectId: "sp-private", projectName: "Secret" },
      ],
      // task_link rows in either direction.
      [
        linkRow({
          kind: "relates_to",
          sourceId: "t1",
          taskId: "r1",
          seqNumber: 8,
          title: "Related",
        }),
        linkRow({
          kind: "duplicate_of",
          sourceId: "t1",
          taskId: "o1",
          seqNumber: 2,
          projectId: "sp-private",
          projectName: "Secret",
        }),
        linkRow({
          kind: "duplicate_of",
          sourceId: "d1",
          taskId: "d1",
          seqNumber: 5,
          title: "Copy",
        }),
        linkRow({
          kind: "relates_to",
          sourceId: "r2",
          taskId: "r2",
          seqNumber: 3,
          title: "Earlier related",
        }),
      ],
      // External links.
      [
        {
          id: "e1",
          kind: "pull_request",
          url: "https://github.com/o/r/pull/12",
          title: null,
          state: "open",
          provider: "github",
          createdAt: new Date("2026-12-01T10:00:00Z"),
        },
      ]
    );

    const res = await loadTaskLinks(actor(), ctx(), {
      blockedBy: [blocker("b1", 3)],
      blocks: [blocker("b2", 4)],
    });

    expect(res.links).toEqual({
      blockedBy: [
        {
          taskId: "b1",
          seqNumber: 3,
          title: "Task b1",
          status: { name: "Open", color: "#fff", type: "OPEN" },
          projectId: "sp-1",
          projectName: "Alpha",
        },
      ],
      blocks: [],
      // Ordered by task number.
      relatesTo: [
        expect.objectContaining({ taskId: "r2", seqNumber: 3 }),
        expect.objectContaining({ taskId: "r1", seqNumber: 8 }),
      ],
      duplicateOf: null,
      duplicates: [expect.objectContaining({ taskId: "d1", seqNumber: 5 })],
      hiddenCount: 2,
      // The hidden blocker is in hiddenCount only; the hidden original counts
      // in both.
      hiddenLinkCount: 1,
      // This task's original is in the private project.
      hiddenDuplicateOf: true,
    });
    expect(res.externalLinks).toEqual([
      {
        id: "e1",
        kind: "pull_request",
        url: "https://github.com/o/r/pull/12",
        title: null,
        state: "open",
        provider: "github",
        label: "o/r#12",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
    ]);
    // The accessible ids are read before any select.
    expect(h.selectQueue).toHaveLength(0);
  });

  it("each task read ANDs notDeleted and the other end is joined on the effective project", async () => {
    h.selectQueue.push([], []);

    await loadTaskLinks(actor(), ctx(), { blockedBy: [], blocks: [] });

    // task_link rows then external links: no blocker lookup without blockers.
    expect(h.selectWheres).toHaveLength(2);
    const linkWhere = render(h.selectWheres[0]);
    expect(linkWhere.sql).toContain(`"task"."deleted_at" is null`);
    expect(linkWhere.params).toEqual(["t1", "t1"]);
    expect(render(h.selectWheres[1]).params).toEqual(["t1"]);
  });

  describe("hiddenDuplicateOf", () => {
    const load = async (rows: unknown[]) => {
      h.accessible = { "ws-1": ["sp-1"] };
      h.selectQueue.push(rows, []);
      return (await loadTaskLinks(actor(), ctx(), { blockedBy: [], blocks: [] }))
        .links;
    };

    it("is true when this task's original is in a project the viewer can't open", async () => {
      const links = await load([
        linkRow({
          kind: "duplicate_of",
          sourceId: "t1",
          taskId: "o1",
          projectId: "sp-private",
        }),
      ]);
      expect(links.hiddenDuplicateOf).toBe(true);
      expect(links.duplicateOf).toBeNull();
    });

    it("is false when the original is visible, and then it is named", async () => {
      const links = await load([
        linkRow({ kind: "duplicate_of", sourceId: "t1", taskId: "o1" }),
      ]);
      expect(links.hiddenDuplicateOf).toBe(false);
      expect(links.duplicateOf).toMatchObject({ taskId: "o1" });
    });

    it("is false for a task that is not a duplicate", async () => {
      expect((await load([])).hiddenDuplicateOf).toBe(false);
    });

    it("is false when only a copy of this task or a related task is hidden", async () => {
      const links = await load([
        linkRow({
          kind: "duplicate_of",
          sourceId: "d1",
          taskId: "d1",
          projectId: "sp-private",
        }),
        linkRow({ taskId: "r1", projectId: "sp-private" }),
      ]);
      expect(links.hiddenDuplicateOf).toBe(false);
      expect(links.hiddenLinkCount).toBe(2);
    });

    it("is false when the original is in the Trash: it is absent, as in linkCard", async () => {
      // The read joins the other end with notDeleted(), so a trashed original
      // produces no row at all.
      const links = await load([]);
      expect(render(h.selectWheres[0]).sql).toContain(
        `"task"."deleted_at" is null`
      );
      expect(links.hiddenDuplicateOf).toBe(false);
      expect(links.hiddenCount).toBe(0);
    });
  });

  it("a hidden blocker counts in hiddenCount but not in hiddenLinkCount", async () => {
    h.accessible = { "ws-1": ["sp-1"] };
    h.selectQueue.push(
      [{ id: "b1", projectId: "sp-private", projectName: "Secret" }],
      [linkRow({ taskId: "r1", seqNumber: 4, projectId: "sp-1" })],
      []
    );

    const res = await loadTaskLinks(actor(), ctx(), {
      blockedBy: [blocker("b1", 3)],
      blocks: [],
    });

    expect(res.links.relatesTo).toEqual([
      expect.objectContaining({ taskId: "r1" }),
    ]);
    expect(res.links.blockedBy).toEqual([]);
    expect(res.links.hiddenCount).toBe(1);
    expect(res.links.hiddenLinkCount).toBe(0);
  });

  it("a hidden related link and a hidden duplicate count in both", async () => {
    h.accessible = { "ws-1": ["sp-1"] };
    h.selectQueue.push(
      [
        linkRow({ taskId: "r1", projectId: "sp-private" }),
        linkRow({
          kind: "duplicate_of",
          sourceId: "t1",
          taskId: "o1",
          projectId: "sp-private",
        }),
      ],
      []
    );

    const res = await loadTaskLinks(actor(), ctx(), {
      blockedBy: [],
      blocks: [],
    });

    expect(res.links.hiddenCount).toBe(2);
    expect(res.links.hiddenLinkCount).toBe(2);
  });

  it("names a duplicate original the viewer can open", async () => {
    h.selectQueue.push(
      [
        linkRow({
          kind: "duplicate_of",
          sourceId: "t1",
          taskId: "o1",
          seqNumber: 2,
          title: "Original",
        }),
      ],
      []
    );

    const res = await loadTaskLinks(actor(), ctx(), {
      blockedBy: [],
      blocks: [],
    });

    expect(res.links.duplicateOf).toMatchObject({
      taskId: "o1",
      seqNumber: 2,
      title: "Original",
      projectId: "sp-1",
      projectName: "Alpha",
    });
    expect(res.links.hiddenCount).toBe(0);
  });

  it("without rows from the caller, reads the blockers itself", async () => {
    h.selectQueue.push(
      [{ ...blocker("b1", 3), projectId: "sp-1", projectName: "Alpha" }], // blockers
      [{ ...blocker("b2", 4), projectId: "sp-2", projectName: "Beta" }], // blocked
      [],
      []
    );

    const res = await loadTaskLinks(actor(), ctx());

    expect(res.links.blockedBy).toEqual([
      expect.objectContaining({ taskId: "b1" }),
    ]);
    expect(res.links.blocks).toEqual([
      expect.objectContaining({ taskId: "b2", projectName: "Beta" }),
    ]);
    const [blockedByWhere, blocksWhere] = h.selectWheres.map(render);
    expect(blockedByWhere.sql).toContain(`"task"."deleted_at" is null`);
    expect(blocksWhere.sql).toContain(`"task"."deleted_at" is null`);
  });

  it("keeps the links inside the task's own project even when that project is archived", async () => {
    // actorAccessibleSpaceIds leaves archived projects out; the task's own
    // project already passed the View check, so it counts as visible.
    h.accessible = { "ws-1": ["sp-2"] };
    h.selectQueue.push(
      [
        linkRow({ taskId: "r1", seqNumber: 4, projectId: "sp-1" }),
        linkRow({ taskId: "r2", seqNumber: 5, projectId: "sp-other-archived" }),
      ],
      []
    );

    const res = await loadTaskLinks(actor(), ctx(), {
      blockedBy: [],
      blocks: [],
    });

    expect(res.links.relatesTo).toEqual([
      expect.objectContaining({ taskId: "r1" }),
    ]);
    expect(res.links.hiddenCount).toBe(1);
  });

  it("an agent only sees the projects it holds a grant on", async () => {
    // The owner reaches sp-1 and sp-2; the agent's grants are checked inside
    // actorAccessibleSpaceIds, which filters the owner's ids.
    h.accessible = { "ws-1": ["sp-1", "sp-2"] };
    const limited = actor({
      agent: {
        id: "ag1",
        name: "Bot",
        image: null,
        workspaceId: "ws-1",
        grants: { "sp-1": "view" },
      },
    });
    h.selectQueue.push([linkRow({ taskId: "r1", projectId: "sp-2" })], []);

    const res = await loadTaskLinks(limited, ctx(), {
      blockedBy: [],
      blocks: [],
    });

    expect(res.links.relatesTo).toEqual([]);
    expect(res.links.hiddenCount).toBe(1);
  });
});

describe("loadLinkSummaries", () => {
  it("starts its three independent queries together, not one after another", async () => {
    h.selectQueue.push(
      [{ taskId: "a", state: "open", n: 1 }],
      [{ owner: "a", kind: "relates_to", seqNumber: 5, projectId: "sp-1" }],
      [{ owner: "a", kind: "relates_to", seqNumber: 6, projectId: "sp-1" }]
    );

    const pending = loadLinkSummaries(["a"], ["sp-1"]);

    // Nothing has been awaited yet: a sequential version would have started
    // one select by now.
    expect(db.select).toHaveBeenCalledTimes(3);
    const res = await pending;
    expect(res.get("a")).toMatchObject({ pullRequests: 1, linkedTasks: 2 });
  });

  it("loadLinkSummaries makes no query for an empty list and picks the best PR state", async () => {
    expect(await loadLinkSummaries([], ["sp-1"])).toEqual(new Map());
    expect(db.select).not.toHaveBeenCalled();

    h.selectQueue.push(
      // PR links per task and state.
      [
        { taskId: "a", state: "closed", n: 2 },
        { taskId: "a", state: "merged", n: 1 },
        { taskId: "a", state: "draft", n: 1 },
        { taskId: "b", state: null, n: 1 },
        { taskId: "c", state: "merged", n: 1 },
        { taskId: "c", state: "closed", n: 1 },
        { taskId: "d", state: "draft", n: 1 },
        { taskId: "d", state: "merged", n: 1 },
        { taskId: "e", state: "open", n: 1 },
        { taskId: "e", state: "draft", n: 1 },
      ],
      [], // links where the task is the source
      [] // links where the task is the target
    );

    const res = await loadLinkSummaries(
      ["a", "b", "c", "d", "e", "f"],
      ["sp-1"]
    );

    expect(db.select).toHaveBeenCalledTimes(3);
    expect(res.get("a")).toEqual({
      pullRequests: 4,
      prState: "draft",
      linkedTasks: 0,
      isDuplicate: false,
      duplicateOfNumber: null,
    });
    // A link without a state counts but has no state to show.
    expect(res.get("b")).toMatchObject({ pullRequests: 1, prState: null });
    expect(res.get("c")).toMatchObject({ prState: "merged" });
    expect(res.get("d")).toMatchObject({ prState: "draft" });
    expect(res.get("e")).toMatchObject({ prState: "open" });
    // Tasks without any link are left out.
    expect(res.has("f")).toBe(false);
  });

  it("counts linked tasks in either direction and names the original of a duplicate", async () => {
    h.selectQueue.push(
      [],
      [
        { owner: "a", kind: "relates_to", seqNumber: 5, projectId: "sp-1" },
        { owner: "a", kind: "duplicate_of", seqNumber: 2, projectId: "sp-1" },
      ],
      [{ owner: "a", kind: "relates_to", seqNumber: 9, projectId: "sp-2" }]
    );

    const res = await loadLinkSummaries(["a"], ["sp-1", "sp-2"]);

    expect(res.get("a")).toEqual({
      pullRequests: 0,
      prState: null,
      linkedTasks: 3,
      isDuplicate: true,
      duplicateOfNumber: 2,
    });
  });

  it("ignores trashed tasks and tasks outside the viewer's projects", async () => {
    h.selectQueue.push(
      [],
      [
        { owner: "a", kind: "relates_to", seqNumber: 5, projectId: "sp-1" },
        {
          owner: "a",
          kind: "relates_to",
          seqNumber: 6,
          projectId: "sp-private",
        },
        { owner: "a", kind: "relates_to", seqNumber: 7, projectId: null },
      ],
      [
        {
          owner: "a",
          kind: "relates_to",
          seqNumber: 8,
          projectId: "sp-private",
        },
      ]
    );

    const res = await loadLinkSummaries(["a"], ["sp-1"]);

    expect(res.get("a")).toMatchObject({ linkedTasks: 1 });
    // The two link reads join the other end's task row and AND notDeleted.
    const [, forward, reverse] = h.selectWheres.map(render);
    expect(forward.sql).toContain(`"task"."deleted_at" is null`);
    expect(reverse.sql).toContain(`"task"."deleted_at" is null`);
  });

  it("counts links inside the project being viewed, archived or not", async () => {
    h.selectQueue.push(
      [],
      [{ owner: "a", kind: "relates_to", seqNumber: 5, projectId: "sp-arch" }],
      [{ owner: "a", kind: "relates_to", seqNumber: 6, projectId: "sp-other" }]
    );

    // The viewer's accessible ids leave the archived project out; the page
    // names the project it is showing.
    const res = await loadLinkSummaries(["a"], ["sp-1"], "sp-arch");

    expect(res.get("a")).toMatchObject({ linkedTasks: 1 });
  });

  it("a hidden original shows Duplicate without a number", async () => {
    h.selectQueue.push(
      [],
      [
        {
          owner: "a",
          kind: "duplicate_of",
          seqNumber: 2,
          projectId: "sp-private",
        },
      ],
      []
    );

    const res = await loadLinkSummaries(["a"], ["sp-1"]);

    expect(res.get("a")).toEqual({
      pullRequests: 0,
      prState: null,
      linkedTasks: 0,
      isDuplicate: true,
      duplicateOfNumber: null,
    });
  });
});
