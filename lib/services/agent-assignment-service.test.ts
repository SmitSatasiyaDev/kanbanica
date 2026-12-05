import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  eq: vi.fn(),
  ne: vi.fn(),
  inArray: vi.fn(),
  and: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  env: { APP_SECRET: "test-app-secret-0123456789abcdef0123" },
}));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/rate-limit-db", () => ({ consumeRateLimits: vi.fn() }));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (importOriginal) =>
  (await import("@/test/authz-mock")).taskContextMock(importOriginal)
);
// Record the conditions the service builds; the real builders still run. The
// db mock never evaluates WHERE, so the filters are asserted on these calls.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.ne.mockImplementation(actual.ne);
  h.inArray.mockImplementation(actual.inArray);
  h.and.mockImplementation(actual.and);
  return { ...actual, eq: h.eq, ne: h.ne, inArray: h.inArray, and: h.and };
});

import type { Table } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { agent, listStatus, space, taskAgentAssignee } from "@/db/schema";
import { SESSION_UNAVAILABLE_ERROR } from "@/lib/agent-sessions";
import { db } from "@/lib/db";
import {
  assignSelf,
  endWorkOnClose,
  insertSelfAssignment,
  listAgentTasks,
  loadAgentAssigneesByTask,
  removeAgentAssignee,
  startWork,
  stopWork,
  touchWork,
  WORK_LIMIT_ERROR,
  WORK_NOTE_TOO_LONG_ERROR,
} from "@/lib/services/agent-assignment-service";
import { type Actor, READ_ONLY_ERROR } from "@/lib/services/actor";
import {
  encodeCursor,
  INVALID_CURSOR_ERROR,
  readCursor,
} from "@/lib/services/cursor";
import { authz, dbState, taskCtx } from "@/test/authz-mock";

const NOW = new Date("2026-12-05T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "Dana",
  email: "dana@example.com",
  source: "mcp",
  tokenId: "tok1",
  scope: "write",
  workspaceId: null,
  ...over,
});
const sessionActor = (over: Partial<Actor> = {}) =>
  actor({
    session: {
      id: "s1",
      name: "Claude Code laptop · 3fa2",
      label: null,
      parentAgentId: null,
      hasWritten: true,
    },
    ...over,
  });
const namedAgentActor = (grants: Record<string, "view" | "edit"> = {}) =>
  actor({
    agent: {
      id: "ag1",
      name: "Release Bot",
      image: null,
      workspaceId: "ws-1",
      grants: { "sp-1": "edit", ...grants },
    },
  });
const webActor = () => actor({ source: "web", tokenId: undefined });

const writesTo = (op: string, table: Table) =>
  dbState.writes.filter((w) => w.op === op && w.table === table);
const valuesOf = (w: { args: unknown[] }) =>
  w.args[w.args.indexOf("values") + 1] as Record<string, unknown>;

// The shared db mock resolves `.returning()` to []. A test that needs rows back
// supplies its own chain for the next write of that kind.
function nextWrite(op: "insert" | "delete" | "update", returned: unknown[]) {
  vi.mocked(db[op]).mockImplementationOnce(((table: unknown) => {
    const write = { op, table, args: [] as unknown[] };
    dbState.writes.push(write);
    const chain: Record<string, unknown> = {};
    for (const m of [
      "values",
      "set",
      "where",
      "onConflictDoNothing",
      "onConflictDoUpdate",
    ]) {
      chain[m] = (...a: unknown[]) => {
        write.args.push(m, ...a);
        return chain;
      };
    }
    chain.returning = (...a: unknown[]) => {
      write.args.push("returning", ...a);
      return Promise.resolve(returned);
    };
    return chain;
  }) as never);
}

const assigneeRow = (over: Record<string, unknown> = {}) => ({
  taskId: "t1",
  agentId: "s1",
  name: "Claude Code laptop · 3fa2",
  kind: "session",
  parentAgentId: null,
  parentName: null,
  ownerUserId: "u1",
  ownerName: "Dana",
  label: null,
  endedAt: null,
  agentLastSeenAt: minutesAgo(1),
  workingSince: null,
  lastSeenAt: null,
  note: null,
  createdAt: minutesAgo(60),
  ...over,
});

beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.clearAllMocks();
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/sp-1": "edit" };
  authz.spaces = { "sp-1": "ws-1" };
  authz.resolveTaskContext.mockResolvedValue(
    taskCtx({ workspaceId: "ws-1", spaceId: "sp-1", listId: "l1" })
  );
});

describe("assignSelf", () => {
  it("assigns the session and logs agent_assignee_added stamped with it", async () => {
    nextWrite("insert", [{ id: "row1" }]);
    dbState.selectQueue.push([assigneeRow({ taskId: "task-V" })]);
    const res = await assignSelf(sessionActor(), "task-V");
    expect(res).toMatchObject({ ok: true, changed: true });
    const insert = writesTo("insert", taskAgentAssignee)[0];
    expect(valuesOf(insert)).toMatchObject({
      taskId: "task-V",
      agentId: "s1",
      workspaceId: "ws-1",
      assignedByUserId: "u1",
    });
    expect(insert.args).toContain("onConflictDoNothing");
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_assignee_added",
      { source: "mcp", agentId: "s1" }
    );
    if (!("agentAssignees" in res)) {
      throw new Error("expected assignees");
    }
    expect(res.agentAssignees.map((a) => a.agentId)).toEqual(["s1"]);
  });

  it("assigning twice changes nothing and logs once", async () => {
    nextWrite("insert", [{ id: "row1" }]);
    nextWrite("insert", []);
    const first = await assignSelf(sessionActor(), "task-V");
    const second = await assignSelf(sessionActor(), "task-V");
    expect(first).toMatchObject({ changed: true });
    expect(second).toMatchObject({ ok: true, changed: false });
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
  });

  it("unassign deletes and logs agent_assignee_removed", async () => {
    nextWrite("delete", [{ id: "row1" }]);
    const res = await assignSelf(sessionActor(), "task-V", { unassign: true });
    expect(res).toMatchObject({ ok: true, changed: true });
    const del = writesTo("delete", taskAgentAssignee)[0];
    expect(del.args).toContain("returning");
    expect(writesTo("insert", taskAgentAssignee)).toHaveLength(0);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_assignee_removed",
      { source: "mcp", agentId: "s1" }
    );
  });

  it("unassigning when not assigned changes nothing", async () => {
    nextWrite("delete", []);
    const res = await assignSelf(sessionActor(), "task-V", { unassign: true });
    expect(res).toMatchObject({ ok: true, changed: false });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a personal token without a session gets the no-session message", async () => {
    const res = await assignSelf(actor(), "task-V");
    expect(res).toEqual({ error: SESSION_UNAVAILABLE_ERROR });
    expect(authz.resolveTaskContext).not.toHaveBeenCalled();
    expect(dbState.writes).toHaveLength(0);
  });

  it("a named agent token without a session assigns the named agent", async () => {
    nextWrite("insert", [{ id: "row1" }]);
    const res = await assignSelf(namedAgentActor(), "task-V");
    expect(res).toMatchObject({ ok: true, changed: true });
    expect(valuesOf(writesTo("insert", taskAgentAssignee)[0])).toMatchObject({
      agentId: "ag1",
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_assignee_added",
      { source: "mcp", agentId: "ag1" }
    );
  });

  it("a view-only owner gets Forbidden", async () => {
    authz.perms = { "ws-1/sp-1": "view" };
    const res = await assignSelf(sessionActor(), "task-V");
    expect(res).toEqual({ error: "Forbidden" });
    expect(dbState.writes).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a named agent with only a view grant gets Forbidden", async () => {
    const res = await assignSelf(namedAgentActor({ "sp-1": "view" }), "task-V");
    expect(res).toEqual({ error: "Forbidden" });
    expect(dbState.writes).toHaveLength(0);
  });

  it("a task the actor cannot resolve is not found", async () => {
    authz.resolveTaskContext.mockResolvedValue(null);
    expect(await assignSelf(sessionActor(), "nope")).toEqual({
      error: "Task not found",
    });
    expect(dbState.writes).toHaveLength(0);
  });

  it("a read-only token is refused before anything else", async () => {
    const res = await assignSelf(sessionActor({ scope: "read" }), "task-V");
    expect(res).toEqual({ error: READ_ONLY_ERROR });
    expect(authz.resolveTaskContext).not.toHaveBeenCalled();
  });

  it("refresh paths include /ws-1/agents", async () => {
    nextWrite("insert", [{ id: "row1" }]);
    await assignSelf(sessionActor(), "task-V");
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1", "/ws-1/agents"],
      { taskId: "task-V" }
    );
  });
});

describe("insertSelfAssignment", () => {
  const tx = () => db as unknown as Parameters<typeof insertSelfAssignment>[0];

  it("inserts the actor's identity in the given transaction", async () => {
    await insertSelfAssignment(tx(), sessionActor(), "t9", "ws-1", NOW);
    const inserts = writesTo("insert", taskAgentAssignee);
    expect(inserts).toHaveLength(1);
    expect(valuesOf(inserts[0])).toMatchObject({
      taskId: "t9",
      agentId: "s1",
      workspaceId: "ws-1",
      assignedByUserId: "u1",
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(typeof valuesOf(inserts[0]).id).toBe("string");
    expect(inserts[0].args).toContain("onConflictDoNothing");
  });

  it("is a no-op for a web actor and a personal token without a session", async () => {
    await insertSelfAssignment(tx(), webActor(), "t9", "ws-1", NOW);
    await insertSelfAssignment(tx(), actor(), "t9", "ws-1", NOW);
    expect(dbState.writes).toHaveLength(0);
  });
});

describe("removeAgentAssignee", () => {
  it("removing an agent keeps the target out of the actor stamp", async () => {
    nextWrite("delete", [{ id: "row1" }]);
    dbState.selectQueue.push([{ name: "Claude Code laptop · 3fa2" }]);
    const res = await removeAgentAssignee(webActor(), "task-V", "s1");
    expect(res).toEqual({ ok: true, changed: true });
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    const [taskId, userId, eventType, meta] = h.writeActivityLog.mock.calls[0];
    expect([taskId, userId, eventType]).toEqual([
      "task-V",
      "u1",
      "agent_assignee_removed",
    ]);
    expect(meta).toEqual({
      targetAgentId: "s1",
      agent_name: "Claude Code laptop · 3fa2",
    });
    expect(meta).not.toHaveProperty("agentId");
  });

  it("deletes only the row of this task and this agent", async () => {
    nextWrite("delete", [{ id: "row1" }]);
    dbState.selectQueue.push([{ name: "Bot" }]);
    await removeAgentAssignee(webActor(), "task-V", "s1");
    const pairs = h.eq.mock.calls.filter(
      ([col]) =>
        col === taskAgentAssignee.taskId || col === taskAgentAssignee.agentId
    );
    expect(pairs).toEqual(
      expect.arrayContaining([
        [taskAgentAssignee.taskId, "task-V"],
        [taskAgentAssignee.agentId, "s1"],
      ])
    );
  });

  it("changes nothing and logs nothing when the agent is not assigned", async () => {
    nextWrite("delete", []);
    const res = await removeAgentAssignee(webActor(), "task-V", "s1");
    expect(res).toEqual({ ok: true, changed: false });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("refreshes the task's pages and the agents page", async () => {
    nextWrite("delete", [{ id: "row1" }]);
    dbState.selectQueue.push([{ name: "Bot" }]);
    await removeAgentAssignee(webActor(), "task-V", "s1");
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1", "/ws-1/agents"],
      { taskId: "task-V" }
    );
  });

  it("needs Edit on the task's project", async () => {
    authz.perms = { "ws-1/sp-1": "view" };
    expect(await removeAgentAssignee(webActor(), "task-V", "s1")).toEqual({
      error: "Forbidden",
    });
    expect(dbState.writes).toHaveLength(0);
  });

  it("a task that cannot be resolved is not found", async () => {
    authz.resolveTaskContext.mockResolvedValue(null);
    expect(await removeAgentAssignee(webActor(), "nope", "s1")).toEqual({
      error: "Task not found",
    });
  });

  it("a read-only token is refused", async () => {
    expect(
      await removeAgentAssignee(actor({ scope: "read" }), "task-V", "s1")
    ).toEqual({ error: READ_ONLY_ERROR });
  });
});

describe("loadAgentAssigneesByTask", () => {
  it("makes no query for an empty list", async () => {
    const res = await loadAgentAssigneesByTask([]);
    expect(res.size).toBe(0);
    expect(db.select).not.toHaveBeenCalled();
  });

  it("joins the agent, its named parent and the owner in one select", async () => {
    dbState.selectQueue.push([assigneeRow()]);
    await loadAgentAssigneesByTask(["t1"], NOW);
    expect(db.select).toHaveBeenCalledTimes(1);
    expect(dbState.selectLog[0].table).toBe(taskAgentAssignee);
  });

  it("shapes a plain assignment", async () => {
    dbState.selectQueue.push([
      assigneeRow({ parentAgentId: "ag1", parentName: "Release Bot" }),
    ]);
    const res = await loadAgentAssigneesByTask(["t1"], NOW);
    expect(res.get("t1")).toEqual([
      {
        agentId: "s1",
        name: "Claude Code laptop · 3fa2",
        kind: "session",
        via: "Release Bot",
        ownerUserId: "u1",
        ownerName: "Dana",
        label: null,
        ended: false,
        working: null,
      },
    ]);
  });

  it("names a deleted parent agent", async () => {
    dbState.selectQueue.push([
      assigneeRow({ parentAgentId: "gone", parentName: null }),
    ]);
    const res = await loadAgentAssigneesByTask(["t1"], NOW);
    expect(res.get("t1")?.[0].via).toBe("Deleted agent");
  });

  it("a named agent has no via and is never ended", async () => {
    dbState.selectQueue.push([
      assigneeRow({
        agentId: "ag1",
        name: "Release Bot",
        kind: "agent",
        agentLastSeenAt: null,
      }),
    ]);
    const res = await loadAgentAssigneesByTask(["t1"], NOW);
    expect(res.get("t1")?.[0]).toMatchObject({
      kind: "agent",
      via: null,
      ended: false,
    });
  });

  it("marks ended and idle sessions ended and their work not live", async () => {
    const working = {
      workingSince: minutesAgo(10),
      lastSeenAt: minutesAgo(1),
      note: "Fixing it",
    };
    dbState.selectQueue.push([
      assigneeRow({ agentId: "ended", endedAt: minutesAgo(5), ...working }),
      assigneeRow({
        agentId: "idle",
        agentLastSeenAt: new Date(NOW.getTime() - 9 * 3_600_000),
        ...working,
      }),
      assigneeRow({ agentId: "fine", ...working }),
    ]);
    const res = await loadAgentAssigneesByTask(["t1"], NOW);
    const byId = new Map((res.get("t1") ?? []).map((a) => [a.agentId, a]));
    expect(byId.get("ended")).toMatchObject({
      ended: true,
      working: { live: false },
    });
    expect(byId.get("idle")).toMatchObject({
      ended: true,
      working: { live: false },
    });
    expect(byId.get("fine")).toMatchObject({
      ended: false,
      working: {
        since: working.workingSince,
        lastSeenAt: working.lastSeenAt,
        note: "Fixing it",
        live: true,
      },
    });
  });

  it("work last seen more than 30 minutes ago is not live", async () => {
    dbState.selectQueue.push([
      assigneeRow({ workingSince: minutesAgo(90), lastSeenAt: minutesAgo(31) }),
    ]);
    const res = await loadAgentAssigneesByTask(["t1"], NOW);
    expect(res.get("t1")?.[0].working).toMatchObject({ live: false });
  });

  it("a claim that was never seen has no last-seen time and is not live", async () => {
    dbState.selectQueue.push([
      assigneeRow({ workingSince: minutesAgo(5), lastSeenAt: null }),
    ]);
    const res = await loadAgentAssigneesByTask(["t1"], NOW);
    expect(res.get("t1")?.[0].working).toMatchObject({
      lastSeenAt: null,
      live: false,
    });
  });

  it("orders live work first, then other work, then by creation time", async () => {
    const live = { workingSince: minutesAgo(5), lastSeenAt: minutesAgo(1) };
    const stale = { workingSince: minutesAgo(90), lastSeenAt: minutesAgo(80) };
    dbState.selectQueue.push([
      assigneeRow({ agentId: "late-idle", createdAt: minutesAgo(10) }),
      assigneeRow({ agentId: "early-idle", createdAt: minutesAgo(50) }),
      assigneeRow({ agentId: "stale", createdAt: minutesAgo(40), ...stale }),
      assigneeRow({ agentId: "live", createdAt: minutesAgo(30), ...live }),
    ]);
    const res = await loadAgentAssigneesByTask(["t1"], NOW);
    expect(res.get("t1")?.map((a) => a.agentId)).toEqual([
      "live",
      "stale",
      "early-idle",
      "late-idle",
    ]);
  });

  it("groups by task", async () => {
    dbState.selectQueue.push([
      assigneeRow({ taskId: "t1", agentId: "a" }),
      assigneeRow({ taskId: "t2", agentId: "b" }),
      assigneeRow({ taskId: "t1", agentId: "c", createdAt: minutesAgo(5) }),
    ]);
    const res = await loadAgentAssigneesByTask(["t1", "t2", "t3"], NOW);
    expect(res.get("t1")?.map((a) => a.agentId)).toEqual(["a", "c"]);
    expect(res.get("t2")?.map((a) => a.agentId)).toEqual(["b"]);
    expect(res.has("t3")).toBe(false);
  });

  it("reads agents of either kind", async () => {
    dbState.selectQueue.push([]);
    await loadAgentAssigneesByTask(["t1"], NOW);
    // Both kinds are joined by id; the query never filters on kind.
    expect(h.eq.mock.calls.some(([col]) => col === agent.kind)).toBe(false);
  });
});

describe("listAgentTasks", () => {
  const taskRow = (over: Record<string, unknown> = {}) => ({
    id: "t1",
    title: "Fix login",
    seqNumber: 7,
    type: "bug",
    priority: "HIGH",
    dueDateStart: null,
    dueDateEnd: "2026-12-10",
    statusId: "st1",
    statusName: "In progress",
    statusColor: "#00f",
    statusType: "ACTIVE",
    listId: "l1",
    listName: "Backlog",
    spaceId: "sp-1",
    spaceName: "Web",
    spaceColor: null,
    spaceLogoEmoji: null,
    workspaceId: "ws-1",
    workspaceName: "Acme",
    workingSince: null,
    assigneeLastSeenAt: null,
    ...over,
  });
  const memberships = [{ workspaceId: "ws-1", role: "MEMBER" }];

  const inArrayOn = (column: unknown) =>
    h.inArray.mock.calls.filter(([col]) => col === column);

  it("listAgentTasks returns only tasks in projects the token reaches", async () => {
    // The owner reaches sp-1 and sp-2; the named agent is granted sp-1 only.
    authz.perms = { "ws-1/sp-1": "edit", "ws-1/sp-2": "edit" };
    dbState.selectQueue.push(memberships, [taskRow()], []);
    const res = await listAgentTasks(namedAgentActor(), {});
    expect(res).toMatchObject({ ok: true });
    const spaceFilters = inArrayOn(space.id);
    expect(spaceFilters).toHaveLength(1);
    expect(spaceFilters[0][1]).toEqual(["sp-1"]);
  });

  it("a personal token without a session gets the no-session message", async () => {
    expect(await listAgentTasks(actor(), {})).toEqual({
      error: SESSION_UNAVAILABLE_ERROR,
    });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("filters to the session's own assignments", async () => {
    dbState.selectQueue.push(memberships, [], []);
    await listAgentTasks(sessionActor(), {});
    expect(
      h.eq.mock.calls.some(
        ([col, value]) => col === taskAgentAssignee.agentId && value === "s1"
      )
    ).toBe(true);
  });

  it("uses the named agent's id when the client keeps no session", async () => {
    dbState.selectQueue.push(memberships, [], []);
    await listAgentTasks(namedAgentActor(), {});
    expect(
      h.eq.mock.calls.some(
        ([col, value]) => col === taskAgentAssignee.agentId && value === "ag1"
      )
    ).toBe(true);
  });

  it("returns nothing when the token is restricted to another workspace", async () => {
    const res = await listAgentTasks(sessionActor({ workspaceId: "ws-9" }), {});
    expect(res).toEqual({ ok: true, tasks: [], nextCursor: null });
  });

  it("leaves completed tasks out unless includeCompleted", async () => {
    dbState.selectQueue.push(memberships, [], []);
    await listAgentTasks(sessionActor(), {});
    expect(
      h.ne.mock.calls.some(
        ([col, value]) => col === listStatus.type && value === "CLOSED"
      )
    ).toBe(true);
    h.ne.mockClear();
    dbState.selectQueue.push(memberships, [], []);
    await listAgentTasks(sessionActor(), { includeCompleted: true });
    expect(h.ne.mock.calls.some(([col]) => col === listStatus.type)).toBe(
      false
    );
  });

  it("shapes tasks like list_my_tasks and adds working", async () => {
    dbState.selectQueue.push(
      memberships,
      [
        taskRow({
          workingSince: new Date(Date.now() - 600_000),
          assigneeLastSeenAt: new Date(Date.now() - 60_000),
        }),
        taskRow({ id: "t2", seqNumber: 8 }),
      ],
      [{ taskId: "t1", tagId: "g1", tagName: "bug", tagColor: "#f00" }]
    );
    const res = await listAgentTasks(sessionActor(), {});
    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks[0]).toEqual({
      id: "t1",
      title: "Fix login",
      seqNumber: 7,
      type: "bug",
      priority: "HIGH",
      dueDateStart: null,
      dueDateEnd: "2026-12-10",
      status: {
        id: "st1",
        name: "In progress",
        color: "#00f",
        type: "ACTIVE",
        role: null,
      },
      list: { id: "l1", name: "Backlog" },
      space: { id: "sp-1", name: "Web", color: null, logoEmoji: null },
      workspace: { id: "ws-1", name: "Acme" },
      tags: [{ id: "g1", name: "bug", color: "#f00" }],
      working: true,
    });
    expect(res.tasks[1]).toMatchObject({ id: "t2", working: false, tags: [] });
    expect(res.nextCursor).toBeNull();
  });

  it("a task in a closed status is not working, even with a live claim", async () => {
    dbState.selectQueue.push(
      memberships,
      [
        taskRow({
          statusType: "CLOSED",
          workingSince: new Date(Date.now() - 600_000),
          assigneeLastSeenAt: new Date(Date.now() - 60_000),
        }),
      ],
      []
    );
    const res = await listAgentTasks(sessionActor(), {
      includeCompleted: true,
    });
    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks[0].working).toBe(false);
  });

  it("pages with an agent_tasks cursor for the last task of a full page", async () => {
    dbState.selectQueue.push(
      memberships,
      [
        taskRow({ id: "t1" }),
        taskRow({ id: "t2", dueDateEnd: "2026-12-11" }),
        taskRow({ id: "t3", dueDateEnd: "2026-12-12" }),
      ],
      []
    );
    const res = await listAgentTasks(sessionActor(), { limit: 2 });
    if (!("tasks" in res)) {
      throw new Error("expected tasks");
    }
    expect(res.tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(readCursor("agent_tasks", res.nextCursor ?? "")).toEqual({
      e: "2026-12-11",
      s: null,
      id: "t2",
    });
  });

  it("the last page has no cursor", async () => {
    dbState.selectQueue.push(memberships, [taskRow()], []);
    const res = await listAgentTasks(sessionActor(), { limit: 2 });
    expect(res).toMatchObject({ ok: true, nextCursor: null });
  });

  it("refuses a malformed cursor and one from another list", async () => {
    expect(
      await listAgentTasks(sessionActor(), { cursor: "garbage!" })
    ).toEqual({ error: INVALID_CURSOR_ERROR });
    const foreign = encodeCursor("my_tasks", { e: null, s: null, id: "t1" });
    expect(await listAgentTasks(sessionActor(), { cursor: foreign })).toEqual({
      error: INVALID_CURSOR_ERROR,
    });
  });

  it("an agent_tasks cursor is accepted", async () => {
    const cursor = encodeCursor("agent_tasks", { e: null, s: null, id: "t1" });
    dbState.selectQueue.push(memberships, [], []);
    expect(await listAgentTasks(sessionActor(), { cursor })).toMatchObject({
      ok: true,
    });
  });
});

// ─── Working now ──────────────────────────────────────────────────────────────

const dialect = new PgDialect();
// Every where clause the service built with and(), rendered to SQL. The db mock
// never evaluates WHERE, so the guards are asserted on the rendered text.
const renderedWheres = () =>
  h.and.mock.results.map((r) => {
    const q = dialect.sqlToQuery(r.value);
    return { sql: q.sql, params: q.params };
  });
const whereWith = (fragment: string) =>
  renderedWheres().find((w) => w.sql.includes(fragment));

describe("startWork", () => {
  it("startWork assigns and marks working, logging agent_work_started", async () => {
    dbState.selectQueue.push([], [{ n: 0 }]);
    const res = await startWork(
      sessionActor(),
      "task-V",
      "  Fixing login  ",
      NOW
    );
    expect(res).toEqual({ ok: true, resumed: false });
    const inserts = writesTo("insert", taskAgentAssignee);
    expect(inserts).toHaveLength(1);
    expect(valuesOf(inserts[0])).toMatchObject({
      taskId: "task-V",
      agentId: "s1",
      workspaceId: "ws-1",
      assignedByUserId: "u1",
      workingSince: NOW,
      lastSeenAt: NOW,
      note: "Fixing login",
    });
    // The conflict clause resets the claim on the (task, agent) pair.
    const conflict = inserts[0].args[
      inserts[0].args.indexOf("onConflictDoUpdate") + 1
    ] as { target: unknown[]; set: Record<string, unknown> };
    expect(conflict.target).toEqual([
      taskAgentAssignee.taskId,
      taskAgentAssignee.agentId,
    ]);
    expect(conflict.set).toEqual({
      workingSince: NOW,
      lastSeenAt: NOW,
      note: "Fixing login",
      updatedAt: NOW,
    });
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_work_started",
      { source: "mcp", agentId: "s1", note: "Fixing login" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1", "/ws-1/agents"],
      { taskId: "task-V" }
    );
  });

  it("works for a named agent without a session", async () => {
    dbState.selectQueue.push([], [{ n: 0 }]);
    const res = await startWork(namedAgentActor(), "task-V", undefined, NOW);
    expect(res).toEqual({ ok: true, resumed: false });
    expect(valuesOf(writesTo("insert", taskAgentAssignee)[0])).toMatchObject({
      agentId: "ag1",
      note: null,
    });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_work_started",
      { source: "mcp", agentId: "ag1", note: null }
    );
  });

  it("starting again while live only refreshes lastSeenAt and the note", async () => {
    dbState.selectQueue.push([
      { workingSince: minutesAgo(20), lastSeenAt: minutesAgo(10) },
    ]);
    nextWrite("update", [{ id: "row1" }]);
    const res = await startWork(sessionActor(), "task-V", "New focus", NOW);
    expect(res).toEqual({ ok: true, resumed: true });
    expect(writesTo("insert", taskAgentAssignee)).toHaveLength(0);
    const updates = writesTo("update", taskAgentAssignee);
    expect(updates).toHaveLength(1);
    expect(updates[0].args[updates[0].args.indexOf("set") + 1]).toEqual({
      lastSeenAt: NOW,
      note: "New focus",
      updatedAt: NOW,
    });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    // The live row means no capacity query.
    expect(db.select).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
  });

  it("starting again without a note keeps the note already shown", async () => {
    dbState.selectQueue.push([
      { workingSince: minutesAgo(20), lastSeenAt: minutesAgo(10) },
    ]);
    nextWrite("update", [{ id: "row1" }]);
    await startWork(sessionActor(), "task-V", undefined, NOW);
    const [update] = writesTo("update", taskAgentAssignee);
    const set = update.args[update.args.indexOf("set") + 1] as object;
    expect(set).toEqual({ lastSeenAt: NOW, updatedAt: NOW });
    expect(set).not.toHaveProperty("note");
  });

  it("a stop_work that races the resume falls through to a fresh start", async () => {
    // The row looked live when read, but stop_work cleared it before the
    // update: the update matches nothing, so this is a new claim, not a resume.
    dbState.selectQueue.push(
      [{ workingSince: minutesAgo(20), lastSeenAt: minutesAgo(10) }],
      [{ n: 0 }]
    );
    nextWrite("update", []);
    const res = await startWork(sessionActor(), "task-V", "Again", NOW);
    expect(res).toEqual({ ok: true, resumed: false });
    // The resume update only matches a row that is still working.
    const guard = whereWith('"working_since" is not null');
    expect(guard?.params).toEqual(["task-V", "s1"]);
    expect(writesTo("insert", taskAgentAssignee)).toHaveLength(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_work_started",
      { source: "mcp", agentId: "s1", note: "Again" }
    );
  });

  it("takes an advisory lock keyed on the agent before it reads or counts claims", async () => {
    dbState.selectQueue.push([], [{ n: 0 }]);
    let selectsBeforeLock = -1;
    vi.mocked(db.execute).mockImplementationOnce((async (query: unknown) => {
      selectsBeforeLock = dbState.selectLog.length;
      dbState.executed.push(query);
      return [];
    }) as never);
    await startWork(sessionActor(), "task-V", undefined, NOW);
    expect(selectsBeforeLock).toBe(0);
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(dbState.executed).toHaveLength(1);
    const q = dialect.sqlToQuery(
      dbState.executed[0] as Parameters<PgDialect["sqlToQuery"]>[0]
    );
    expect(q.sql).toContain("pg_advisory_xact_lock(hashtext(");
    expect(q.params).toEqual(["s1"]);
    // The claim read and the count run inside the same transaction.
    expect(dbState.selectLog.map((c) => c.inTx)).toEqual([true, true]);
  });

  it("starting after 30 idle minutes logs again", async () => {
    dbState.selectQueue.push(
      [{ workingSince: minutesAgo(120), lastSeenAt: minutesAgo(31) }],
      [{ n: 0 }]
    );
    const res = await startWork(sessionActor(), "task-V", undefined, NOW);
    expect(res).toEqual({ ok: true, resumed: false });
    expect(writesTo("insert", taskAgentAssignee)).toHaveLength(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_work_started",
      { source: "mcp", agentId: "s1", note: null }
    );
  });

  it("a claim that was stopped counts as not live", async () => {
    dbState.selectQueue.push(
      [{ workingSince: null, lastSeenAt: minutesAgo(1) }],
      [{ n: 0 }]
    );
    const res = await startWork(sessionActor(), "task-V", undefined, NOW);
    expect(res).toEqual({ ok: true, resumed: false });
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
  });

  it("the 11th live task is refused", async () => {
    dbState.selectQueue.push([], [{ n: 10 }]);
    const res = await startWork(sessionActor(), "task-V", undefined, NOW);
    expect(res).toEqual({ error: WORK_LIMIT_ERROR });
    expect(WORK_LIMIT_ERROR).toBe(
      "This agent is already working on 10 tasks. Call stop_work on one first."
    );
    expect(dbState.writes).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("the 10th live task is allowed", async () => {
    dbState.selectQueue.push([], [{ n: 9 }]);
    expect(
      await startWork(sessionActor(), "task-V", undefined, NOW)
    ).toMatchObject({ ok: true });
  });

  it("counts only this identity's live working rows", async () => {
    dbState.selectQueue.push([], [{ n: 0 }]);
    await startWork(sessionActor(), "task-V", undefined, NOW);
    const count = whereWith('"working_since" is not null');
    expect(count?.sql).toContain('"task_agent_assignee"."agent_id" = $');
    expect(count?.sql).toContain('"last_seen_at" >=');
    expect(count?.params).toContain("s1");
    // Live window: 30 minutes before now.
    expect(count?.params).toContain(minutesAgo(30).toISOString());
  });

  it("does not count claims on tasks that are closed or in the Trash", async () => {
    dbState.selectQueue.push([], [{ n: 0 }]);
    await startWork(sessionActor(), "task-V", undefined, NOW);
    const count = whereWith('"working_since" is not null');
    // The count joins task and list_status, so a closed or trashed task's
    // leftover claim does not block new work.
    expect(count?.sql).toContain('"task"."deleted_at" is null');
    expect(count?.sql).toContain('"list_status"."type" <> $');
    expect(count?.params).toContain("CLOSED");
    const [, counted] = dbState.selectLog;
    expect(counted.table).toBe(taskAgentAssignee);
  });

  it("a note over 280 characters is refused", async () => {
    const res = await startWork(sessionActor(), "task-V", "x".repeat(281), NOW);
    expect(res).toEqual({ error: WORK_NOTE_TOO_LONG_ERROR });
    expect(WORK_NOTE_TOO_LONG_ERROR).toBe(
      "Keep the note under 280 characters."
    );
    expect(dbState.writes).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("trims the note, keeps 280 characters and stores blank as null", async () => {
    dbState.selectQueue.push([], [{ n: 0 }], [], [{ n: 0 }]);
    await startWork(sessionActor(), "task-V", ` ${"x".repeat(280)} `, NOW);
    await startWork(sessionActor(), "task-V", "   ", NOW);
    const [long, blank] = writesTo("insert", taskAgentAssignee);
    expect(valuesOf(long).note).toBe("x".repeat(280));
    expect(valuesOf(blank).note).toBeNull();
  });

  it("cleans the note like a session name: no control, bidi or zero-width characters", async () => {
    dbState.selectQueue.push([], [{ n: 0 }]);
    const hidden = [0x20_2e, 0x20_0b, 0x20_60, 0xfe_ff]
      .map((cp) => String.fromCodePoint(cp))
      .join("");
    await startWork(
      sessionActor(),
      "task-V",
      `${hidden}Fix\u0000   the\tlogin\n bug${hidden}`,
      NOW
    );
    const [insert] = writesTo("insert", taskAgentAssignee);
    expect(valuesOf(insert).note).toBe("Fix the login bug");
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_work_started",
      { source: "mcp", agentId: "s1", note: "Fix the login bug" }
    );
  });

  it("a note of only hidden characters is no note", async () => {
    dbState.selectQueue.push([], [{ n: 0 }]);
    await startWork(
      sessionActor(),
      "task-V",
      String.fromCodePoint(0x20_0b, 0x20_2e),
      NOW
    );
    expect(valuesOf(writesTo("insert", taskAgentAssignee)[0]).note).toBeNull();
  });

  it("a view-only owner can't start work", async () => {
    authz.perms = { "ws-1/sp-1": "view" };
    const res = await startWork(sessionActor(), "task-V", undefined, NOW);
    expect(res).toEqual({ error: "Forbidden" });
    expect(dbState.writes).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a named agent with only a view grant can't start work", async () => {
    const res = await startWork(
      namedAgentActor({ "sp-1": "view" }),
      "task-V",
      undefined,
      NOW
    );
    expect(res).toEqual({ error: "Forbidden" });
    expect(dbState.writes).toHaveLength(0);
  });

  it("refuses read-only tokens, personal tokens without a session and unknown tasks", async () => {
    expect(
      await startWork(sessionActor({ scope: "read" }), "task-V", undefined, NOW)
    ).toEqual({ error: READ_ONLY_ERROR });
    expect(await startWork(actor(), "task-V", undefined, NOW)).toEqual({
      error: SESSION_UNAVAILABLE_ERROR,
    });
    expect(authz.resolveTaskContext).not.toHaveBeenCalled();
    authz.resolveTaskContext.mockResolvedValue(null);
    expect(await startWork(sessionActor(), "nope", undefined, NOW)).toEqual({
      error: "Task not found",
    });
    expect(dbState.writes).toHaveLength(0);
  });
});

describe("stopWork", () => {
  it("stopWork keeps the assignment and logs; a second stop returns stopped false", async () => {
    nextWrite("update", [{ id: "row1" }]);
    nextWrite("update", []);
    const first = await stopWork(sessionActor(), "task-V");
    const second = await stopWork(sessionActor(), "task-V");
    expect(first).toEqual({ ok: true, stopped: true });
    expect(second).toEqual({ ok: true, stopped: false });
    expect(writesTo("delete", taskAgentAssignee)).toHaveLength(0);
    const [update] = writesTo("update", taskAgentAssignee);
    const set = update.args[update.args.indexOf("set") + 1] as Record<
      string,
      unknown
    >;
    expect(set).toMatchObject({ workingSince: null, note: null });
    expect(set).not.toHaveProperty("lastSeenAt");
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_work_stopped",
      { source: "mcp", agentId: "s1", reason: "stopped" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1", "/ws-1/agents"],
      { taskId: "task-V" }
    );
  });

  it("only touches this identity's row, and only while it is working", async () => {
    nextWrite("update", []);
    await stopWork(sessionActor(), "task-V");
    const where = whereWith('"working_since" is not null');
    expect(where?.sql).toContain('"task_agent_assignee"."task_id" = $');
    expect(where?.sql).toContain('"task_agent_assignee"."agent_id" = $');
    expect(where?.params).toEqual(["task-V", "s1"]);
  });

  it("a view-only owner can still stop work", async () => {
    authz.perms = { "ws-1/sp-1": "view" };
    nextWrite("update", [{ id: "row1" }]);
    expect(await stopWork(sessionActor(), "task-V")).toEqual({
      ok: true,
      stopped: true,
    });
  });

  it("an owner with no access to the project is refused", async () => {
    authz.perms = {};
    expect(await stopWork(sessionActor(), "task-V")).toEqual({
      error: "Forbidden",
    });
    expect(dbState.writes).toHaveLength(0);
  });

  it("refuses read-only tokens, personal tokens without a session and unknown tasks", async () => {
    expect(await stopWork(sessionActor({ scope: "read" }), "task-V")).toEqual({
      error: READ_ONLY_ERROR,
    });
    expect(await stopWork(actor(), "task-V")).toEqual({
      error: SESSION_UNAVAILABLE_ERROR,
    });
    authz.resolveTaskContext.mockResolvedValue(null);
    expect(await stopWork(sessionActor(), "nope")).toEqual({
      error: "Task not found",
    });
    expect(dbState.writes).toHaveLength(0);
  });
});

describe("touchWork", () => {
  it("touchWork runs no query without an agent identity and throttles in the WHERE", async () => {
    touchWork(actor(), "task-V", NOW);
    touchWork(webActor(), "task-V", NOW);
    expect(db.update).not.toHaveBeenCalled();

    touchWork(sessionActor(), "task-V", NOW);
    expect(db.update).toHaveBeenCalledTimes(1);
    expect(db.update).toHaveBeenCalledWith(taskAgentAssignee);
    const [update] = writesTo("update", taskAgentAssignee);
    expect(update.args[update.args.indexOf("set") + 1]).toEqual({
      lastSeenAt: NOW,
      updatedAt: NOW,
    });
    const where = whereWith('"last_seen_at" <');
    expect(where?.sql).toContain('"working_since" is not null');
    expect(where?.sql).toContain('"task_agent_assignee"."task_id" = $');
    expect(where?.sql).toContain('"task_agent_assignee"."agent_id" = $');
    // Rows seen within the last minute are left alone, and a claim that
    // lapsed (not seen for 30 minutes) is not extended.
    expect(where?.params).toEqual([
      "task-V",
      "s1",
      new Date(NOW.getTime() - 60_000).toISOString(),
      new Date(NOW.getTime() - 1_800_000).toISOString(),
    ]);
    // A fire-and-forget heartbeat never logs or refreshes.
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("touchWork does not revive a lapsed claim", () => {
    touchWork(sessionActor(), "task-V", NOW);
    const where = whereWith('"last_seen_at" <');
    // Only a claim seen within WORK_LIVE_MS is extended; a lapsed one needs
    // start_work, which counts it against the limit, logs and refreshes.
    expect(where?.sql).toMatch(
      /"last_seen_at" < \$\d+ and "task_agent_assignee"\."last_seen_at" >= \$\d+/u
    );
    expect(where?.params).toContain(
      new Date(NOW.getTime() - 30 * 60_000).toISOString()
    );
  });

  it("a failing update is logged and never thrown", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(db.update).mockImplementationOnce((() => {
      throw new Error("db down");
    }) as never);
    expect(() => touchWork(sessionActor(), "task-V", NOW)).not.toThrow();
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    log.mockRestore();
  });
});

describe("endWorkOnClose", () => {
  it("endWorkOnClose clears working with reason completed", async () => {
    nextWrite("update", [{ id: "row1", workspaceId: "ws-1" }]);
    await endWorkOnClose(sessionActor(), "task-V");
    const [update] = writesTo("update", taskAgentAssignee);
    const set = update.args[update.args.indexOf("set") + 1] as Record<
      string,
      unknown
    >;
    expect(set).toMatchObject({ workingSince: null, note: null });
    expect(set).not.toHaveProperty("lastSeenAt");
    expect(whereWith('"working_since" is not null')?.params).toEqual([
      "task-V",
      "s1",
    ]);
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "task-V",
      "u1",
      "agent_work_stopped",
      { source: "mcp", agentId: "s1", reason: "completed" }
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", ["/ws-1/agents"], {
      taskId: "task-V",
    });
  });

  it("logs nothing when the identity was not working on the task", async () => {
    nextWrite("update", []);
    await endWorkOnClose(sessionActor(), "task-V");
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("is a no-op for a web actor and a personal token without a session", async () => {
    await endWorkOnClose(webActor(), "task-V");
    await endWorkOnClose(actor(), "task-V");
    expect(db.update).not.toHaveBeenCalled();
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });
});
