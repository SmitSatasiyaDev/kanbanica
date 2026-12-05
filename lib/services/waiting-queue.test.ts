import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The waiting queue is four reads in a fixed order: the actor's workspaces
// (db.select), the candidates (db.select), the latest moves
// (db.selectDistinctOn) and the tags of the page (db.select). The local db mock
// feeds each from one queue and records what the builder was given, because
// the shared mock never evaluates WHERE: the guards are asserted on the
// rendered SQL.

type Call = {
  kind: "select" | "selectDistinctOn";
  distinctOn?: unknown[];
  from?: unknown;
  joins: { table: unknown; on: unknown }[];
  where?: unknown;
  orderBy?: unknown[];
};

const h = vi.hoisted(() => ({
  queue: [] as unknown[][],
  calls: [] as Call[],
}));

vi.mock("@/lib/db", () => {
  const chainFor = (call: Call) => {
    const rows = h.queue.shift() ?? [];
    h.calls.push(call);
    const chain: Record<string, unknown> = {};
    chain.from = (t: unknown) => {
      call.from = t;
      return chain;
    };
    for (const m of ["leftJoin", "innerJoin"]) {
      chain[m] = (table: unknown, on: unknown) => {
        call.joins.push({ table, on });
        return chain;
      };
    }
    chain.where = (w: unknown) => {
      call.where = w;
      return chain;
    };
    chain.orderBy = (...o: unknown[]) => {
      call.orderBy = o;
      return chain;
    };
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (
      resolve: (v: unknown) => unknown,
      reject?: (e: unknown) => unknown
    ) => Promise.resolve(rows).then(resolve, reject);
    return chain;
  };
  return {
    db: {
      select: vi.fn(() => chainFor({ kind: "select", joins: [] })),
      selectDistinctOn: vi.fn((distinctOn: unknown[]) =>
        chainFor({ kind: "selectDistinctOn", distinctOn, joins: [] })
      ),
    },
  };
});
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);

import { activityLog, listStatus } from "@/db/schema";
import type { Actor } from "@/lib/services/actor";
import {
  encodeCursor,
  INVALID_CURSOR_ERROR,
  readCursor,
} from "@/lib/services/cursor";
import {
  countWaitingOnMe,
  listWaitingOnMe,
} from "@/lib/services/waiting-queue";
import { authz } from "@/test/authz-mock";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(sql`${q}` as Parameters<PgDialect["sqlToQuery"]>[0]);

const T0 = 1_796_000_000_000;

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "Rohit",
  email: "r@x.io",
  source: "mcp",
  tokenId: "tok",
  scope: "write",
  workspaceId: null,
  ...over,
});

const member = [{ workspaceId: "ws-1", role: "MEMBER" }];

// One candidate row, as the candidate select returns it.
const cand = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Task ${id}`,
  seqNumber: 7,
  type: "TASK",
  priority: "MEDIUM",
  dueDateStart: null,
  dueDateEnd: "2026-12-24",
  statusId: "st-wait",
  statusName: "Waiting on You",
  statusColor: "#f59e0b",
  statusType: "ACTIVE",
  statusRole: "waiting_on_owner",
  listId: "l1",
  listName: "Board",
  spaceId: "sp1",
  spaceName: "Alpha",
  spaceColor: null,
  spaceLogoEmoji: null,
  workspaceId: "ws-1",
  workspaceName: "WS",
  assignedToMe: false,
  updatedMs: String(T0),
  ...over,
});

// One latest-move row, as the movers select returns it.
const mover = (taskId: string, over: Record<string, unknown> = {}) => ({
  taskId,
  userId: "u1",
  agentId: null,
  source: null,
  createdMs: String(T0 + 60_000),
  userName: "Rohit",
  agentName: null,
  ...over,
});

const selects = () => h.calls.filter((c) => c.kind === "select");
const distincts = () => h.calls.filter((c) => c.kind === "selectDistinctOn");

beforeEach(() => {
  h.queue = [];
  h.calls = [];
  authz.reset();
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/sp1": "edit" };
});

describe("listWaitingOnMe", () => {
  it("assigned human sees a task in a waiting_on_owner status", async () => {
    h.queue = [member, [cand("t1", { assignedToMe: true })], [], []];

    const res = await listWaitingOnMe(actor({ source: "web" }), {});

    expect(res).toEqual({
      ok: true,
      nextCursor: null,
      tasks: [
        {
          id: "t1",
          seqNumber: 7,
          title: "Task t1",
          type: "TASK",
          priority: "MEDIUM",
          dueDateStart: null,
          dueDateEnd: "2026-12-24",
          status: {
            id: "st-wait",
            name: "Waiting on You",
            color: "#f59e0b",
            type: "ACTIVE",
            role: "waiting_on_owner",
          },
          list: { id: "l1", name: "Board" },
          space: { id: "sp1", name: "Alpha", color: null, logoEmoji: null },
          workspace: { id: "ws-1", name: "WS" },
          tags: [],
          waiting: {
            since: new Date(T0).toISOString(),
            assignedToMe: true,
            movedBy: null,
          },
        },
      ],
    });
  });

  it("an agent's move puts the task in its owner's queue", async () => {
    h.queue = [
      member,
      [cand("t1")],
      [mover("t1", { agentId: "ag1", agentName: "Bot", source: "mcp" })],
      [],
    ];

    const res = await listWaitingOnMe(actor(), {});

    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks).toHaveLength(1);
    expect(res.tasks[0].waiting).toEqual({
      since: new Date(T0 + 60_000).toISOString(),
      assignedToMe: false,
      movedBy: { type: "agent", id: "ag1", name: "Bot" },
    });
  });

  it("a deleted agent reads as Deleted agent", async () => {
    h.queue = [
      member,
      [cand("t1")],
      [mover("t1", { agentId: "ag1", agentName: null })],
      [],
    ];

    const res = await listWaitingOnMe(actor(), {});

    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks[0].waiting.movedBy).toEqual({
      type: "agent",
      id: "ag1",
      name: "Deleted agent",
    });
  });

  it("a person's own manual move doesn't", async () => {
    h.queue = [member, [cand("t1")], [mover("t1")], []];

    const res = await listWaitingOnMe(actor({ source: "web" }), {});

    expect(res).toEqual({ ok: true, tasks: [], nextCursor: null });
  });

  it("an agent of someone else doesn't put the task in my queue", async () => {
    h.queue = [
      member,
      [cand("t1")],
      [mover("t1", { userId: "u2", agentId: "ag9", agentName: "Their bot" })],
      [],
    ];

    const res = await listWaitingOnMe(actor(), {});

    expect(res).toEqual({ ok: true, tasks: [], nextCursor: null });
  });

  it("an assigned person still sees a task that someone else moved, with the mover named", async () => {
    h.queue = [
      member,
      [cand("t1", { assignedToMe: true })],
      [mover("t1", { userId: "u2", userName: "Una" })],
      [],
    ];

    const res = await listWaitingOnMe(actor({ source: "web" }), {});

    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks[0].waiting.movedBy).toEqual({
      type: "human",
      id: "u2",
      name: "Una",
    });
    expect(res.tasks[0].waiting.assignedToMe).toBe(true);
  });

  it("an MCP move without a session counts as the owner's agent", async () => {
    h.queue = [
      member,
      [cand("t1")],
      [mover("t1", { agentId: null, source: "mcp" })],
      [],
    ];

    const res = await listWaitingOnMe(actor(), {});

    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks).toHaveLength(1);
    expect(res.tasks[0].waiting.movedBy).toEqual({
      type: "human",
      id: "u1",
      name: "Rohit",
    });
  });

  it("a mover whose user row is gone reads as Deleted User", async () => {
    h.queue = [
      member,
      [cand("t1", { assignedToMe: true })],
      [mover("t1", { userId: "u2", userName: null })],
      [],
    ];

    const res = await listWaitingOnMe(actor({ source: "web" }), {});

    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks[0].waiting.movedBy?.name).toBe("Deleted User");
  });

  it("the latest move into the current status decides the mover", async () => {
    // The owner's manual move is the latest row: it wins over an earlier
    // agent move, so the unassigned owner doesn't see the task.
    h.queue = [member, [cand("t1")], [mover("t1", { source: null })], []];
    const res = await listWaitingOnMe(actor({ source: "web" }), {});
    expect(res).toEqual({ ok: true, tasks: [], nextCursor: null });

    // How "latest" and "into the current status" are asked of the database:
    // one row per task, status_changed rows whose meta.to is the task's
    // current status, newest first, ties by id.
    const [movers] = distincts();
    expect(movers.distinctOn).toHaveLength(1);
    expect(render(movers.distinctOn?.[0]).sql).toBe('"activity_log"."task_id"');
    expect(movers.from).toBe(activityLog);
    const taskJoin = render(movers.joins[0].on);
    expect(taskJoin.sql).toContain('"activity_log"."task_id"');
    expect(taskJoin.sql).toContain('"activity_log"."meta"->>\'to\'');
    expect(taskJoin.sql).toContain('"task"."status_id"');
    const where = render(movers.where);
    expect(where.sql).toContain('"activity_log"."task_id" in ($1)');
    expect(where.sql).toContain('"activity_log"."event_type" = $2');
    expect(where.params).toEqual(["t1", "status_changed"]);
    const order = (movers.orderBy ?? []).map((o) => render(o).sql);
    expect(order).toEqual([
      '"activity_log"."task_id"',
      '"activity_log"."created_at" desc',
      '"activity_log"."id" desc',
    ]);
  });

  it("a task without a move row uses updatedAt as since", async () => {
    h.queue = [
      member,
      [cand("t1", { assignedToMe: true, updatedMs: String(T0 - 5000) })],
      [],
      [],
    ];

    const res = await listWaitingOnMe(actor({ source: "web" }), {});

    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks[0].waiting.since).toBe(new Date(T0 - 5000).toISOString());
    expect(res.tasks[0].waiting.movedBy).toBeNull();
  });

  it("orders oldest wait first and pages with a waiting cursor", async () => {
    const rows = [
      cand("t-b", { assignedToMe: true, updatedMs: String(T0 + 2000) }),
      cand("t-c", { assignedToMe: true, updatedMs: String(T0 + 1000) }),
      cand("t-a", { assignedToMe: true, updatedMs: String(T0 + 1000) }),
    ];
    const run = (cursor?: string) => {
      h.queue = [member, rows, [], []];
      h.calls = [];
      return listWaitingOnMe(actor({ source: "web" }), { limit: 2, cursor });
    };

    const first = await run();
    if (!("tasks" in first)) {
      throw new Error("expected tasks");
    }
    // Equal waits break by id; the oldest wait comes first.
    expect(first.tasks.map((t) => t.id)).toEqual(["t-a", "t-c"]);
    expect(first.nextCursor).not.toBeNull();
    expect(readCursor("waiting", first.nextCursor as string)).toEqual({
      w: String(T0 + 1000),
      id: "t-c",
    });

    const second = await run(first.nextCursor as string);
    if (!("tasks" in second)) {
      throw new Error("expected tasks");
    }
    expect(second.tasks.map((t) => t.id)).toEqual(["t-b"]);
    expect(second.nextCursor).toBeNull();
  });

  it("limit null returns every task with no cursor", async () => {
    h.queue = [
      member,
      [
        cand("t1", { assignedToMe: true }),
        cand("t2", { assignedToMe: true }),
        cand("t3", { assignedToMe: true }),
      ],
      [],
      [],
    ];

    const res = await listWaitingOnMe(actor({ source: "web" }), {
      limit: null,
    });

    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks).toHaveLength(3);
    expect(res.nextCursor).toBeNull();
  });

  it("a my_tasks cursor is Invalid cursor", async () => {
    const res = await listWaitingOnMe(actor(), {
      cursor: encodeCursor("my_tasks", { e: null, s: null, id: "t1" }),
    });

    expect(res).toEqual({ error: INVALID_CURSOR_ERROR });
    expect(h.calls).toHaveLength(0);
  });

  it("loads the tags of the returned page only", async () => {
    h.queue = [
      member,
      [
        cand("t1", { assignedToMe: true, updatedMs: String(T0) }),
        cand("t2", { assignedToMe: true, updatedMs: String(T0 + 1) }),
      ],
      [],
      [{ taskId: "t1", tagId: "g1", tagName: "area:ui", tagColor: "#fff" }],
    ];

    const res = await listWaitingOnMe(actor({ source: "web" }), { limit: 1 });

    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks[0].tags).toEqual([
      { id: "g1", name: "area:ui", color: "#fff" },
    ]);
    const tagQuery = render(selects()[2].where);
    expect(tagQuery.params).toEqual(["t1"]);
  });

  it("a named agent only sees granted projects", async () => {
    authz.perms = { "ws-1/sp1": "edit", "ws-1/sp2": "edit" };
    h.queue = [member, [], []];

    await listWaitingOnMe(
      actor({
        agent: {
          id: "ag1",
          name: "Bot",
          image: null,
          workspaceId: "ws-1",
          grants: { sp1: "view" },
        },
      }),
      {}
    );

    const where = render(selects()[1].where);
    expect(where.sql).toContain('"space"."id" in ($');
    expect(where.params).toContain("sp1");
    expect(where.params).not.toContain("sp2");
  });

  it("no accessible projects: no task query", async () => {
    authz.perms = {};
    h.queue = [member];

    const res = await listWaitingOnMe(actor(), {});

    expect(res).toEqual({ ok: true, tasks: [], nextCursor: null });
    expect(h.calls).toHaveLength(1);
  });

  it("no workspace for the actor: nothing else runs", async () => {
    h.queue = [[]];

    const res = await listWaitingOnMe(actor(), {});

    expect(res).toEqual({ ok: true, tasks: [], nextCursor: null });
    expect(h.calls).toHaveLength(1);
  });

  it("a workspace outside the token restriction is empty with no query", async () => {
    const res = await listWaitingOnMe(actor({ workspaceId: "ws-9" }), {
      workspaceId: "ws-1",
    });

    expect(res).toEqual({ ok: true, tasks: [], nextCursor: null });
    expect(h.calls).toHaveLength(0);
  });

  it("no candidates: no movers query", async () => {
    h.queue = [member, []];

    const res = await listWaitingOnMe(actor(), {});

    expect(res).toEqual({ ok: true, tasks: [], nextCursor: null });
    expect(distincts()).toHaveLength(0);
  });

  it("the candidate query keeps live tasks in waiting_on_owner statuses of accessible projects", async () => {
    h.queue = [member, [], []];

    await listWaitingOnMe(actor(), {});

    const [, candidates] = selects();
    const joinedTables = candidates.joins.map((j) => j.table);
    expect(joinedTables).toContain(listStatus);
    const where = render(candidates.where);
    expect(where.sql).toContain('"list_status"."role" = $');
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.sql).toContain('"task"."is_archived" = $');
    expect(where.sql).toContain('"list"."is_archived" = $');
    expect(where.sql).toContain('"space"."id" in ($');
    expect(where.params).toEqual(
      expect.arrayContaining(["waiting_on_owner", false, "sp1"])
    );
  });
});

describe("countWaitingOnMe", () => {
  it("countWaitingOnMe counts the same set", async () => {
    const rows = [
      cand("t1", { assignedToMe: true }),
      cand("t2"), // agent move by me
      cand("t3"), // my own manual move: out
      cand("t4"), // nobody's: out
    ];
    const movers = [
      mover("t2", { agentId: "ag1", agentName: "Bot" }),
      mover("t3"),
    ];

    h.queue = [member, rows, movers, []];
    const listed = await listWaitingOnMe(actor(), { limit: null });
    if (!("tasks" in listed)) {
      throw new Error("expected tasks");
    }

    h.queue = [member, rows, movers];
    h.calls = [];
    const count = await countWaitingOnMe(actor());

    expect(count).toBe(listed.tasks.length);
    expect(count).toBe(2);
    // Steps 1-7 only: no tag query.
    expect(selects()).toHaveLength(2);
  });

  it("counts 0 with no accessible project", async () => {
    authz.perms = {};
    h.queue = [member];

    expect(await countWaitingOnMe(actor())).toBe(0);
  });
});
