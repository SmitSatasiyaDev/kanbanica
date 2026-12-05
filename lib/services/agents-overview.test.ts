import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";
import { webActor } from "@/lib/services/actor";

const h = vi.hoisted(() => ({
  and: vi.fn(),
  inArray: vi.fn(),
  lte: vi.fn(),
}));

// Record the conditions the read model builds; the real builders still run.
// The shared db mock never evaluates WHERE, so the SQL guards (project scope,
// Trash, 30-minute window, 7-day window) are asserted on the rendered SQL.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.and.mockImplementation(actual.and);
  h.inArray.mockImplementation(actual.inArray);
  h.lte.mockImplementation(actual.lte);
  return { ...actual, and: h.and, inArray: h.inArray, lte: h.lte };
});
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import { db } from "@/lib/db";
import { getAccessibleSpaceIds } from "@/lib/permissions";
import { getAgentsOverview } from "@/lib/services/agents-overview";
import { effectiveTaskSpaceId } from "@/lib/services/task-context";
import { authz, dbState } from "@/test/authz-mock";

const NOW = new Date("2026-12-05T12:00:00.000Z");
// The page passes the signed-in person as a web actor.
const viewer = webActor({ user: { id: "viewer", name: "Viewer" } });
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const hoursAgo = (hrs: number) => minutesAgo(hrs * 60);
const daysAgo = (d: number) => hoursAgo(d * 24);

const dialect = new PgDialect();
// The where clause of each task query, in call order: working, assigned, done.
function wheres() {
  return h.and.mock.results.map((r) => dialect.sqlToQuery(r.value));
}

const taskBits = (o: Record<string, unknown> = {}) => ({
  taskId: "t1",
  seqNumber: 7,
  title: "Fix login",
  spaceId: "sp-1",
  spaceName: "Web",
  statusName: "In progress",
  statusColor: "#3b82f6",
  statusType: "ACTIVE",
  priority: "HIGH",
  dueDateEnd: "2026-12-10",
  ...o,
});

const agentBits = (o: Record<string, unknown> = {}) => ({
  agentId: "s1",
  agentName: "Claude Code · 3fa2",
  agentKind: "session",
  agentParentId: null,
  agentParentName: null,
  agentLabel: null,
  agentOwnerUserId: "u-owner",
  agentEndedAt: null,
  agentLastSeenAt: minutesAgo(1),
  ...o,
});

const workingRow = (o: Record<string, unknown> = {}) => ({
  ...taskBits(),
  ...agentBits(),
  workingSince: minutesAgo(10),
  lastSeenAt: minutesAgo(2),
  note: "Reading the auth code",
  ...o,
});

const assigneeRow = (o: Record<string, unknown> = {}) => ({
  taskId: "t1",
  ...agentBits(),
  workingSince: null,
  lastSeenAt: null,
  ...o,
});

const doneRow = (o: Record<string, unknown> = {}) => ({
  ...taskBits({ statusName: "Done", statusType: "CLOSED" }),
  ...agentBits(),
  doneAt: hoursAgo(3),
  doneByUserId: "u-owner",
  ...o,
});

type Queue = {
  working?: unknown[];
  tasks?: unknown[];
  done?: unknown[];
  agents?: unknown[];
  owners?: unknown[];
};

// Selects run in this order: working, assigned tasks, done (started together),
// then the assigned tasks' agents (only with assigned tasks), then the owners.
function queue(q: Queue) {
  const tasks = q.tasks ?? [];
  dbState.selectQueue = [
    q.working ?? [],
    tasks,
    q.done ?? [],
    ...(tasks.length > 0 ? [q.agents ?? []] : []),
    ...(q.owners ? [q.owners] : []),
  ];
}

const owner = (
  id: string,
  name: string | null,
  image: string | null = null
) => ({
  id,
  name,
  image,
});

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.and.mockClear();
  h.inArray.mockClear();
  h.lte.mockClear();
  authz.memberships = { "ws-1": "MEMBER" };
  authz.spaces = { "sp-1": "ws-1", "sp-2": "ws-1", "sp-private": "ws-1" };
  authz.perms = { "ws-1/sp-1": "view", "ws-1/sp-2": "edit" };
});

describe("getAgentsOverview: project access", () => {
  it("returns only tasks in projects the viewer can access", async () => {
    queue({});

    await getAgentsOverview(viewer, "ws-1", NOW);

    expect(getAccessibleSpaceIds).toHaveBeenCalledWith("viewer", "ws-1");
    const scoped = h.inArray.mock.calls.filter(
      (c) => c[0] === effectiveTaskSpaceId
    );
    // working, assigned and done each scope on the project ids
    expect(scoped).toHaveLength(3);
    for (const call of scoped) {
      expect([...(call[1] as string[])].sort()).toEqual(["sp-1", "sp-2"]);
    }
    for (const call of h.inArray.mock.calls) {
      expect(JSON.stringify(call[1])).not.toContain("sp-private");
    }
    for (const w of wheres()) {
      expect(w.params).not.toContain("sp-private");
    }
  });

  it("reads project access through the actor wrappers: an agent actor is capped by its grants", async () => {
    // The page passes a web actor, but the next caller may pass an agent actor;
    // it then sees only the projects it holds a grant on.
    const agentViewer: Actor = {
      ...viewer,
      source: "mcp",
      agent: {
        id: "ag1",
        name: "Release Bot",
        image: null,
        workspaceId: "ws-1",
        grants: { "sp-2": "view" },
      },
    };
    queue({});

    await getAgentsOverview(agentViewer, "ws-1", NOW);

    const scoped = h.inArray.mock.calls.filter(
      (c) => c[0] === effectiveTaskSpaceId
    );
    expect(scoped).toHaveLength(3);
    for (const call of scoped) {
      expect(call[1]).toEqual(["sp-2"]);
    }
  });

  it("no accessible projects: no task queries", async () => {
    authz.perms = {};
    authz.memberships = { "ws-1": "MEMBER" };
    queue({ working: [workingRow()] });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res).toEqual({ owners: [], working: [], assigned: [], done: [] });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("every task read is workspace-scoped, outside the Trash, and not archived", async () => {
    queue({});

    await getAgentsOverview(viewer, "ws-1", NOW);

    const [working, assigned, done] = wheres();
    for (const w of [working, assigned, done]) {
      expect(w.sql).toContain('"task"."workspace_id" = $');
      expect(w.params).toContain("ws-1");
      expect(w.sql).toContain('"task"."deleted_at" is null');
      expect(w.sql).toContain('"task"."is_archived" = $');
      expect(w.params).toContain(false);
      // Tasks in an archived list are hidden; a task with no list stays.
      expect(w.sql).toContain(
        '("list"."id" is null or "list"."is_archived" = $'
      );
    }
    // Working and assigned skip closed tasks; done requires one.
    for (const w of [working, assigned]) {
      expect(w.sql).toContain('"list_status"."type" is null');
      expect(w.sql).toContain('"list_status"."type" <> $');
      expect(w.params).toContain("CLOSED");
    }
    expect(done.sql).toContain('"list_status"."type" = $');
    expect(done.params).toContain("CLOSED");
  });
});

describe("getAgentsOverview: working", () => {
  it("working leaves out ended sessions and work older than 30 minutes", async () => {
    queue({});

    await getAgentsOverview(viewer, "ws-1", NOW);

    const [working] = wheres();
    expect(working.sql).toContain(
      '"task_agent_assignee"."working_since" is not null'
    );
    expect(working.sql).toContain('"task_agent_assignee"."last_seen_at" >= $');
    expect(working.params).toContain(minutesAgo(30).toISOString());
    expect(working.sql).toContain('"agent"."ended_at" is null');
    expect(working.sql).toContain('"task_agent_assignee"."workspace_id" = $');
  });

  it("maps a working row with its agent, owner, times and note", async () => {
    queue({
      working: [
        workingRow({
          agentLabel: "Refactoring auth",
          workingSince: minutesAgo(10),
          lastSeenAt: minutesAgo(2),
        }),
      ],
      owners: [owner("u-owner", "Olivia")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.working).toEqual([
      {
        taskId: "t1",
        seqNumber: 7,
        title: "Fix login",
        spaceId: "sp-1",
        spaceName: "Web",
        status: { name: "In progress", color: "#3b82f6", type: "ACTIVE" },
        priority: "HIGH",
        dueDateEnd: "2026-12-10",
        agentId: "s1",
        name: "Claude Code · 3fa2",
        session: true,
        via: null,
        label: "Refactoring auth",
        ended: false,
        ownerUserId: "u-owner",
        since: minutesAgo(10).toISOString(),
        lastSeenAt: minutesAgo(2).toISOString(),
        note: "Reading the auth code",
      },
    ]);
  });

  it("a claim that was never seen is not shown, like it is not live on the chips", async () => {
    // The SQL window already needs a last_seen_at; a null one gets no fallback
    // to the start time.
    queue({
      working: [workingRow({ lastSeenAt: null })],
      owners: [],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.working).toEqual([]);
  });

  it("a task with no status has a null status", async () => {
    queue({
      working: [
        workingRow({ statusName: null, statusColor: null, statusType: null }),
      ],
      owners: [owner("u-owner", "Olivia")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.working[0].status).toBeNull();
  });
});

describe("getAgentsOverview: stable order", () => {
  const orderOf = (call: { orderBy?: unknown[] }) =>
    (call.orderBy ?? []).map((o) => dialect.sqlToQuery(o as SQL).sql);

  it("working and done break ties on the row id, so the page does not jump between refreshes", async () => {
    queue({});

    await getAgentsOverview(viewer, "ws-1", NOW);

    // Started together, in this order: working, assigned tasks, done.
    const [working, , done] = dbState.selectLog;
    expect(orderOf(working)).toEqual([
      '"task_agent_assignee"."working_since" desc',
      '"task_agent_assignee"."id" asc',
    ]);
    expect(orderOf(done)).toEqual([
      '"activity_log"."created_at" desc',
      '"activity_log"."id" desc',
    ]);
  });
});

describe("getAgentsOverview: via", () => {
  it("via names the named agent for its sessions", async () => {
    queue({
      working: [
        workingRow({
          taskId: "t1",
          agentId: "s1",
          agentParentId: "ag-1",
          agentParentName: "Triage bot",
        }),
        workingRow({ taskId: "t2", agentId: "s2" }),
        workingRow({
          taskId: "t3",
          agentId: "s3",
          agentParentId: "ag-gone",
          agentParentName: null,
        }),
        workingRow({
          taskId: "t4",
          agentId: "ag-1",
          agentName: "Triage bot",
          agentKind: "agent",
        }),
      ],
      owners: [owner("u-owner", "Olivia")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    const byTask = Object.fromEntries(res.working.map((w) => [w.taskId, w]));
    expect(byTask.t1).toMatchObject({ session: true, via: "Triage bot" });
    // A session on a personal token has no named agent.
    expect(byTask.t2).toMatchObject({ session: true, via: null });
    // A named agent that was deleted since reads "Deleted agent".
    expect(byTask.t3).toMatchObject({ session: true, via: "Deleted agent" });
    // A named agent is not a session and has no "via".
    expect(byTask.t4).toMatchObject({
      session: false,
      via: null,
      name: "Triage bot",
    });
  });
});

describe("getAgentsOverview: assigned", () => {
  it("assigned keeps ended sessions, marked ended", async () => {
    queue({
      tasks: [taskBits({ taskId: "t1" })],
      agents: [
        assigneeRow({
          agentId: "s-ended",
          agentName: "Old session",
          agentEndedAt: hoursAgo(2),
        }),
        assigneeRow({
          agentId: "s-idle",
          agentName: "Idle session",
          agentLastSeenAt: hoursAgo(9),
        }),
        assigneeRow({ agentId: "s-live", agentName: "Live session" }),
      ],
      owners: [owner("u-owner", "Olivia")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.assigned).toHaveLength(1);
    expect(res.assigned[0].agents.map((a) => [a.agentId, a.ended])).toEqual([
      ["s-ended", true],
      ["s-idle", true],
      ["s-live", false],
    ]);
  });

  it("assigned lists every agent on the task, with via", async () => {
    queue({
      tasks: [taskBits({ taskId: "t1" })],
      agents: [
        assigneeRow({
          agentId: "s1",
          agentParentId: "ag-1",
          agentParentName: "Triage bot",
          agentLabel: "Triaging",
        }),
        assigneeRow({
          agentId: "ag-2",
          agentName: "Docs bot",
          agentKind: "agent",
        }),
      ],
      owners: [owner("u-owner", "Olivia")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.assigned[0]).toMatchObject({
      taskId: "t1",
      title: "Fix login",
      status: { name: "In progress", color: "#3b82f6", type: "ACTIVE" },
      agents: [
        {
          agentId: "s1",
          session: true,
          via: "Triage bot",
          label: "Triaging",
          ended: false,
        },
        { agentId: "ag-2", session: false, via: null, name: "Docs bot" },
      ],
    });
  });

  it("assigned is workingNow only for a live, unended working claim", async () => {
    queue({
      tasks: [
        taskBits({ taskId: "t-live" }),
        taskBits({ taskId: "t-stale" }),
        taskBits({ taskId: "t-ended" }),
        taskBits({ taskId: "t-none" }),
      ],
      agents: [
        assigneeRow({
          taskId: "t-live",
          workingSince: hoursAgo(1),
          lastSeenAt: minutesAgo(29),
        }),
        assigneeRow({
          taskId: "t-stale",
          workingSince: hoursAgo(2),
          lastSeenAt: minutesAgo(31),
        }),
        assigneeRow({
          taskId: "t-ended",
          workingSince: hoursAgo(1),
          lastSeenAt: minutesAgo(5),
          agentEndedAt: minutesAgo(3),
        }),
        assigneeRow({ taskId: "t-none" }),
      ],
      owners: [owner("u-owner", "Olivia")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.assigned.map((a) => [a.taskId, a.workingNow])).toEqual([
      ["t-live", true],
      ["t-stale", false],
      ["t-ended", false],
      ["t-none", false],
    ]);
  });

  it("assigned owner is the first agent that has not ended, else the first agent", async () => {
    queue({
      tasks: [taskBits({ taskId: "t1" }), taskBits({ taskId: "t2" })],
      agents: [
        assigneeRow({
          taskId: "t1",
          agentId: "s-a",
          agentOwnerUserId: "u-first",
          agentEndedAt: hoursAgo(1),
        }),
        assigneeRow({
          taskId: "t1",
          agentId: "s-b",
          agentOwnerUserId: "u-second",
        }),
        assigneeRow({
          taskId: "t2",
          agentId: "s-c",
          agentOwnerUserId: "u-first",
          agentEndedAt: hoursAgo(1),
        }),
        assigneeRow({
          taskId: "t2",
          agentId: "s-d",
          agentOwnerUserId: "u-second",
          agentEndedAt: hoursAgo(2),
        }),
      ],
      owners: [owner("u-first", "Ann"), owner("u-second", "Bob")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.assigned.map((a) => [a.taskId, a.ownerUserId])).toEqual([
      ["t1", "u-second"],
      ["t2", "u-first"],
    ]);
  });

  it("assigned lists every distinct owner of the shown agents, lead owner first", async () => {
    queue({
      tasks: [taskBits({ taskId: "t1" })],
      agents: [
        assigneeRow({
          agentId: "s-a",
          agentOwnerUserId: "u-colleague",
        }),
        assigneeRow({ agentId: "s-b", agentOwnerUserId: "u-me" }),
        assigneeRow({ agentId: "s-c", agentOwnerUserId: "u-colleague" }),
      ],
      owners: [owner("u-colleague", "Cole"), owner("u-me", "Me")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    // The lead (first live agent) stays `ownerUserId`; the page's "Only mine"
    // filter uses the full list, so a shared task is not dropped.
    expect(res.assigned[0]).toMatchObject({
      ownerUserId: "u-colleague",
      ownerUserIds: ["u-colleague", "u-me"],
    });
  });

  it("assigned keeps the order of the task query (latest assignment first)", async () => {
    queue({
      tasks: [taskBits({ taskId: "t-new" }), taskBits({ taskId: "t-old" })],
      agents: [
        assigneeRow({ taskId: "t-old" }),
        assigneeRow({ taskId: "t-new", agentId: "s2" }),
      ],
      owners: [owner("u-owner", "Olivia")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.assigned.map((a) => a.taskId)).toEqual(["t-new", "t-old"]);
  });

  it("asks for the agents of the assigned tasks only", async () => {
    queue({
      tasks: [taskBits({ taskId: "t1" }), taskBits({ taskId: "t2" })],
      agents: [],
    });

    await getAgentsOverview(viewer, "ws-1", NOW);

    const call = h.inArray.mock.calls.find((c) =>
      (c[1] as unknown[]).includes("t1")
    );
    expect(call?.[1]).toEqual(["t1", "t2"]);
  });
});

describe("getAgentsOverview: done", () => {
  it("done keeps only agent status changes in the last 7 days whose target is the current closed status", async () => {
    queue({});

    await getAgentsOverview(viewer, "ws-1", NOW);

    const [, , done] = wheres();
    expect(done.params).toContain("status_changed");
    expect(done.sql).toContain('"activity_log"."event_type" = $');
    expect(done.sql).toContain('"activity_log"."agent_id" is not null');
    expect(done.sql).toContain('"activity_log"."created_at" >= $');
    expect(done.params).toContain(daysAgo(7).toISOString());
    // The row's target status is the task's status now.
    expect(done.sql).toContain(
      `"activity_log"."meta"->>'to' = "task"."status_id"`
    );
    // And no later status change replaced it.
    expect(done.sql).toContain("not exists");
    expect(done.sql).toContain('"list_status"."type" = $');
    expect(done.params).toContain("CLOSED");
  });

  it("maps a done row; the owner is the activity row's user", async () => {
    queue({
      done: [
        doneRow({
          agentParentId: "ag-1",
          agentParentName: "Triage bot",
          doneAt: hoursAgo(3),
          doneByUserId: "u-doer",
        }),
      ],
      owners: [owner("u-doer", "Dana")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.done).toEqual([
      {
        taskId: "t1",
        seqNumber: 7,
        title: "Fix login",
        spaceId: "sp-1",
        spaceName: "Web",
        status: { name: "Done", color: "#3b82f6", type: "CLOSED" },
        priority: "HIGH",
        dueDateEnd: "2026-12-10",
        agentId: "s1",
        name: "Claude Code · 3fa2",
        session: true,
        via: "Triage bot",
        label: null,
        ended: false,
        ownerUserId: "u-doer",
        doneAt: hoursAgo(3).toISOString(),
      },
    ]);
  });

  it("a deleted agent's done row reads Deleted agent", async () => {
    queue({
      done: [
        doneRow({
          agentId: "ag-gone",
          agentName: null,
          agentKind: null,
          agentOwnerUserId: null,
          agentLastSeenAt: null,
        }),
      ],
      owners: [owner("u-owner", "Olivia")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.done[0]).toMatchObject({
      agentId: "ag-gone",
      name: "Deleted agent",
      session: false,
      via: null,
      ended: false,
    });
  });

  it("done shows a task once, with its latest agent close", async () => {
    queue({
      done: [
        doneRow({ agentId: "s-new", doneAt: hoursAgo(1) }),
        doneRow({ agentId: "s-old", doneAt: hoursAgo(5) }),
        doneRow({ taskId: "t2", agentId: "s-x", doneAt: hoursAgo(2) }),
      ],
      owners: [owner("u-owner", "Olivia")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.done.map((d) => [d.taskId, d.agentId])).toEqual([
      ["t1", "s-new"],
      ["t2", "s-x"],
    ]);
  });
});

type Captured = {
  joins: unknown[];
  orderBy: unknown[];
  limit: number | undefined;
};

// Replaces db.select with a chain that records each query's joins, order by
// and limit (in call order) and still serves rows from the select queue.
function captureSelects(): Captured[] {
  const captured: Captured[] = [];
  vi.mocked(db.select).mockImplementation((() => {
    const rows = dbState.selectQueue.shift() ?? [];
    const c: Captured = { joins: [], orderBy: [], limit: undefined };
    captured.push(c);
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "where", "groupBy"]) {
      chain[m] = () => chain;
    }
    for (const m of ["leftJoin", "innerJoin"]) {
      chain[m] = (table: unknown) => {
        c.joins.push(table);
        return chain;
      };
    }
    chain.orderBy = (...o: unknown[]) => {
      c.orderBy = o;
      return chain;
    };
    chain.limit = (n: number) => {
      c.limit = n;
      return chain;
    };
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  }) as never);
  return captured;
}

const render = (x: unknown) => dialect.sqlToQuery(x as SQL);

describe("getAgentsOverview: caps", () => {
  it("working is capped at 200, done at 100, assigned scans 2000 assignee rows", async () => {
    queue({});
    const captured = captureSelects();

    await getAgentsOverview(viewer, "ws-1", NOW);

    expect(captured.map((c) => c.limit)).toEqual([200, 2000, 100]);
  });

  it("assigned orders the newest assignee rows first, then limits, before it dedupes", async () => {
    queue({});
    const captured = captureSelects();

    await getAgentsOverview(viewer, "ws-1", NOW);

    const orderBy = captured[1].orderBy.map((o) => render(o).sql);
    expect(orderBy).toEqual([
      '"task_agent_assignee"."created_at" desc',
      '"task"."id" desc',
    ]);
    expect(captured[1].limit).toBe(2000);
  });

  it("assigned dedupes the scanned rows by task, newest first, down to 200", async () => {
    const rows = Array.from({ length: 250 }, (_, i) => `t${i}`).flatMap(
      (id) => [taskBits({ taskId: id }), taskBits({ taskId: id })]
    );
    queue({ tasks: rows, agents: [] });

    await getAgentsOverview(viewer, "ws-1", NOW);

    const call = h.inArray.mock.calls.find((c) =>
      (c[1] as unknown[]).includes("t0")
    );
    const ids = call?.[1] as string[];
    expect(ids).toHaveLength(200);
    expect(ids[0]).toBe("t0");
    expect(ids[199]).toBe("t199");
  });
});

describe("getAgentsOverview: agents per assigned task", () => {
  const MAX = 20;

  it("keeps at most 20 agents per task, live agents first, in one window query", async () => {
    queue({ tasks: [taskBits({ taskId: "t1" })], agents: [] });
    const captured = captureSelects();

    await getAgentsOverview(viewer, "ws-1", NOW);

    // The agents select has no global limit; the cap is per task.
    expect(captured[3].limit).toBeUndefined();
    const ranked = captured[3].joins[0] as {
      _: { sql: { getSQL(): SQL } };
    };
    const inner = render(ranked._.sql.getSQL());
    expect(inner.sql).toContain(
      'row_number() over (partition by "task_agent_assignee"."task_id" order by ("agent"."ended_at" is null) desc, "task_agent_assignee"."created_at" desc'
    );
    expect(inner.sql).toContain('"task_agent_assignee"."task_id" in (');
    expect(inner.params).toContain("t1");
    // The outer query keeps rows ranked 1..20 only.
    const lte = h.lte.mock.calls.at(-1);
    expect(lte?.[1]).toBe(MAX);
  });

  it("a task with more than 20 agents still shows its live agent and is working now", async () => {
    // What the window query returns: 19 ended sessions and the live one (the
    // rest of the task's agents are ranked out in SQL).
    const ended = Array.from({ length: 19 }, (_, i) =>
      assigneeRow({
        agentId: `s-ended-${i}`,
        agentOwnerUserId: "u-ended",
        agentEndedAt: hoursAgo(2),
      })
    );
    const live = assigneeRow({
      agentId: "s-live",
      agentOwnerUserId: "u-live",
      workingSince: hoursAgo(1),
      lastSeenAt: minutesAgo(2),
    });
    queue({
      tasks: [taskBits({ taskId: "t1" })],
      agents: [...ended, live],
      owners: [owner("u-live", "Liv"), owner("u-ended", "Ed")],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.assigned).toHaveLength(1);
    expect(res.assigned[0].agents).toHaveLength(20);
    expect(res.assigned[0].agents.some((a) => a.agentId === "s-live")).toBe(
      true
    );
    // lead and workingNow come from the kept rows
    expect(res.assigned[0].ownerUserId).toBe("u-live");
    expect(res.assigned[0].workingNow).toBe(true);
  });
});

describe("getAgentsOverview: owners", () => {
  it("groups: the viewer's own owner entry comes first with isMe", async () => {
    queue({
      working: [
        workingRow({ taskId: "t1", agentOwnerUserId: "u-zed" }),
        workingRow({ taskId: "t2", agentOwnerUserId: "viewer" }),
      ],
      tasks: [taskBits({ taskId: "t3" })],
      agents: [assigneeRow({ taskId: "t3", agentOwnerUserId: "u-ann" })],
      done: [doneRow({ taskId: "t4", doneByUserId: "u-zed" })],
      owners: [
        owner("u-zed", "Zed", "avatars/u-zed/a.webp"),
        owner("viewer", "Vera"),
        owner("u-ann", "Ann"),
      ],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.owners).toEqual([
      { userId: "viewer", name: "Vera", image: null, isMe: true },
      { userId: "u-ann", name: "Ann", image: null, isMe: false },
      {
        userId: "u-zed",
        name: "Zed",
        image: "avatars/u-zed/a.webp",
        isMe: false,
      },
    ]);
  });

  it("owners come from one select over the distinct owner ids", async () => {
    queue({
      working: [
        workingRow({ taskId: "t1", agentOwnerUserId: "u-a" }),
        workingRow({ taskId: "t2", agentOwnerUserId: "u-a" }),
      ],
      done: [doneRow({ taskId: "t3", doneByUserId: "u-b" })],
      owners: [owner("u-a", "Ann"), owner("u-b", "Bob")],
    });

    await getAgentsOverview(viewer, "ws-1", NOW);

    // working + assigned tasks + done + owners
    expect(db.select).toHaveBeenCalledTimes(4);
    const call = h.inArray.mock.calls.find((c) =>
      (c[1] as unknown[]).includes("u-a")
    );
    expect(call?.[1]).toEqual(["u-a", "u-b"]);
  });

  it("an owner whose account is gone still gets an entry, with no name", async () => {
    queue({
      working: [workingRow({ agentOwnerUserId: "u-gone" })],
      owners: [],
    });

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res.owners).toEqual([
      { userId: "u-gone", name: null, image: null, isMe: false },
    ]);
  });

  it("no rows: no owners and no owner query", async () => {
    queue({});

    const res = await getAgentsOverview(viewer, "ws-1", NOW);

    expect(res).toEqual({ owners: [], working: [], assigned: [], done: [] });
    expect(db.select).toHaveBeenCalledTimes(3);
  });
});
