import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, ne, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  agent,
  list,
  listStatus,
  space,
  tag,
  task,
  taskAgentAssignee,
  taskTag,
  user,
  workspace,
} from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { isSessionIdle, isWorkLive } from "@/lib/agent-limits";
import { SESSION_UNAVAILABLE_ERROR } from "@/lib/agent-sessions";
import { DELETED_AGENT_LABEL } from "@/lib/author";
import { db } from "@/lib/db";
import { hasPermissionLevel } from "@/lib/permissions";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import {
  type Actor,
  actorAgentId,
  READ_ONLY_ERROR,
  withActorSource,
} from "@/lib/services/actor";
import {
  actorAccessibleSpaceIds,
  actorSpacePermission,
} from "@/lib/services/actor-access";
import {
  encodeCursor,
  INVALID_CURSOR_ERROR,
  pageOf,
  readCursor,
} from "@/lib/services/cursor";
import {
  allowedWorkspaces,
  resolveTaskContext,
  type TaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import type { MyTask, TaskServiceError } from "@/lib/services/task-service";
import { notDeleted } from "@/lib/task-visibility";

// Which agent identities are on a task. Assigned = a `task_agent_assignee` row
// exists. Agents assign themselves (a session or a named agent); people only see
// the assignment and can remove it. A session's access is its token's, so every
// permission check here reads the actor's own grants, never the session.

export type AgentAssigneeView = {
  agentId: string;
  name: string;
  kind: "agent" | "session";
  // The named agent a session runs under; "Deleted agent" when that agent is gone.
  via: string | null;
  ownerUserId: string;
  ownerName: string | null;
  label: string | null;
  // The session ended, or sat idle past SESSION_IDLE_END_MS.
  ended: boolean;
  working: {
    since: Date;
    lastSeenAt: Date;
    note: string | null;
    // Seen recently enough, on a session that has not ended.
    live: boolean;
  } | null;
};

// The client or a transaction: both can insert.
type DbOrTx = Pick<typeof db, "insert">;

const DEFAULT_AGENT_TASKS_LIMIT = 50;
const MAX_AGENT_TASKS_LIMIT = 200;

function agentsPath(workspaceId: string): string {
  return `/${workspaceId}/agents`;
}

function refreshAssignment(ctx: TaskContext) {
  void refreshWorkspace(
    ctx.workspaceId,
    [...taskRevalidatePaths(ctx), agentsPath(ctx.workspaceId)],
    { taskId: ctx.taskId }
  );
}

// ─── Self-assignment ──────────────────────────────────────────────────────────

/**
 * Assigns the actor's own agent identity to a task, or removes it with
 * `unassign`. Idempotent: `changed` says whether a row was added or removed.
 * Needs Edit on the task's project. Returns the task's agent assignees.
 */
export async function assignSelf(
  actor: Actor,
  taskId: string,
  opts: { unassign?: boolean } = {}
): Promise<
  | { ok: true; changed: boolean; agentAssignees: AgentAssigneeView[] }
  | TaskServiceError
> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const agentId = actorAgentId(actor);
  if (!agentId) {
    return { error: SESSION_UNAVAILABLE_ERROR };
  }

  const ctx = await resolveTaskContext(taskId, actor);
  if (!ctx) {
    return { error: "Task not found" };
  }
  const permission = await actorSpacePermission(
    actor,
    ctx.workspaceId,
    ctx.spaceId
  );
  if (permission === null || !hasPermissionLevel(permission, "edit")) {
    return { error: "Forbidden" };
  }

  const now = new Date();
  const touched = opts.unassign
    ? await db
        .delete(taskAgentAssignee)
        .where(
          and(
            eq(taskAgentAssignee.taskId, taskId),
            eq(taskAgentAssignee.agentId, agentId)
          )
        )
        .returning({ id: taskAgentAssignee.id })
    : await db
        .insert(taskAgentAssignee)
        .values({
          id: randomUUID(),
          taskId,
          agentId,
          workspaceId: ctx.workspaceId,
          assignedByUserId: actor.userId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: taskAgentAssignee.id });
  const changed = touched.length > 0;

  if (changed) {
    // The actor stamp is the assignee itself.
    await writeActivityLog(
      taskId,
      actor.userId,
      opts.unassign ? "agent_assignee_removed" : "agent_assignee_added",
      withActorSource(actor, {})
    );
    refreshAssignment(ctx);
  }

  const assignees = await loadAgentAssigneesByTask([taskId], now);
  return { ok: true, changed, agentAssignees: assignees.get(taskId) ?? [] };
}

/**
 * Assigns the actor's agent identity to a task inside the transaction that
 * creates it. No-op for web actors and for personal tokens without a session.
 */
export async function insertSelfAssignment(
  tx: DbOrTx,
  actor: Actor,
  taskId: string,
  workspaceId: string,
  now: Date
): Promise<void> {
  const agentId = actorAgentId(actor);
  if (!agentId) {
    return;
  }
  await tx
    .insert(taskAgentAssignee)
    .values({
      id: randomUUID(),
      taskId,
      agentId,
      workspaceId,
      assignedByUserId: actor.userId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
}

/**
 * Removes one agent from a task. Needs Edit on the task's project. Used by the
 * web, where a person removes an agent assignee. The activity row is written by
 * the actor, so the removed agent goes under `targetAgentId`: the key `agentId`
 * would stamp the row as written by that agent.
 */
export async function removeAgentAssignee(
  actor: Actor,
  taskId: string,
  agentId: string
): Promise<{ ok: true; changed: boolean } | TaskServiceError> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const ctx = await resolveTaskContext(taskId, actor);
  if (!ctx) {
    return { error: "Task not found" };
  }
  const permission = await actorSpacePermission(
    actor,
    ctx.workspaceId,
    ctx.spaceId
  );
  if (permission === null || !hasPermissionLevel(permission, "edit")) {
    return { error: "Forbidden" };
  }

  const removed = await db
    .delete(taskAgentAssignee)
    .where(
      and(
        eq(taskAgentAssignee.taskId, taskId),
        eq(taskAgentAssignee.agentId, agentId)
      )
    )
    .returning({ id: taskAgentAssignee.id });
  if (removed.length === 0) {
    return { ok: true, changed: false };
  }

  const [target] = await db
    .select({ name: agent.name })
    .from(agent)
    .where(eq(agent.id, agentId))
    .limit(1);
  await writeActivityLog(
    taskId,
    actor.userId,
    "agent_assignee_removed",
    withActorSource(actor, {
      targetAgentId: agentId,
      agent_name: target?.name ?? DELETED_AGENT_LABEL,
    })
  );
  refreshAssignment(ctx);
  return { ok: true, changed: true };
}

// ─── Reading assignees ────────────────────────────────────────────────────────

const parentAgent = alias(agent, "parent_agent");

// Live work first, then other work, then the order they were assigned in.
function groupOf(view: AgentAssigneeView): number {
  if (view.working?.live) {
    return 0;
  }
  return view.working ? 1 : 2;
}

/**
 * The agent assignees of the given tasks, keyed by task id (tasks with none are
 * absent). One query for any number of tasks, none for an empty list. The
 * caller has already checked the actor may see the tasks.
 */
export async function loadAgentAssigneesByTask(
  taskIds: string[],
  now: Date = new Date()
): Promise<Map<string, AgentAssigneeView[]>> {
  const byTask = new Map<string, AgentAssigneeView[]>();
  if (taskIds.length === 0) {
    return byTask;
  }
  const rows = await db
    .select({
      taskId: taskAgentAssignee.taskId,
      agentId: taskAgentAssignee.agentId,
      name: agent.name,
      kind: agent.kind,
      parentAgentId: agent.parentAgentId,
      parentName: parentAgent.name,
      ownerUserId: agent.ownerUserId,
      ownerName: user.name,
      label: agent.label,
      endedAt: agent.endedAt,
      agentLastSeenAt: agent.lastSeenAt,
      workingSince: taskAgentAssignee.workingSince,
      lastSeenAt: taskAgentAssignee.lastSeenAt,
      note: taskAgentAssignee.note,
      createdAt: taskAgentAssignee.createdAt,
    })
    .from(taskAgentAssignee)
    .innerJoin(agent, eq(agent.id, taskAgentAssignee.agentId))
    .leftJoin(parentAgent, eq(parentAgent.id, agent.parentAgentId))
    .leftJoin(user, eq(user.id, agent.ownerUserId))
    .where(inArray(taskAgentAssignee.taskId, taskIds))
    .orderBy(asc(taskAgentAssignee.createdAt), asc(taskAgentAssignee.id));

  const entries = rows.map((row) => {
    const isSession = row.kind === "session";
    const ended =
      isSession &&
      (row.endedAt !== null || isSessionIdle(row.agentLastSeenAt, now));
    const view: AgentAssigneeView = {
      agentId: row.agentId,
      name: row.name,
      kind: isSession ? "session" : "agent",
      via: row.parentAgentId ? (row.parentName ?? DELETED_AGENT_LABEL) : null,
      ownerUserId: row.ownerUserId,
      ownerName: row.ownerName,
      label: row.label,
      ended,
      working: row.workingSince
        ? {
            since: row.workingSince,
            lastSeenAt: row.lastSeenAt ?? row.workingSince,
            note: row.note,
            live: !ended && isWorkLive(row.lastSeenAt, row.workingSince, now),
          }
        : null,
    };
    return { taskId: row.taskId, createdAt: row.createdAt, view };
  });
  entries.sort(
    (a, b) =>
      groupOf(a.view) - groupOf(b.view) ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.view.agentId.localeCompare(b.view.agentId)
  );
  for (const { taskId, view } of entries) {
    const existing = byTask.get(taskId) ?? [];
    existing.push(view);
    byTask.set(taskId, existing);
  }
  return byTask;
}

// ─── listAgentTasks ───────────────────────────────────────────────────────────

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_AGENT_TASKS_LIMIT;
  }
  return Math.min(Math.max(Math.floor(value), 1), MAX_AGENT_TASKS_LIMIT);
}

/**
 * The tasks assigned to the actor's agent identity (a session, or the named
 * agent when the client keeps no session), across the workspaces and projects
 * its token reaches. Same filters, order and fields as `listMyTasks`, plus
 * `working`: the claim is live and the task is still open.
 */
export async function listAgentTasks(
  actor: Actor,
  opts: { includeCompleted?: boolean; limit?: number; cursor?: string }
): Promise<
  | {
      ok: true;
      tasks: (MyTask & { working: boolean })[];
      nextCursor: string | null;
    }
  | TaskServiceError
> {
  const agentId = actorAgentId(actor);
  if (!agentId) {
    return { error: SESSION_UNAVAILABLE_ERROR };
  }
  const after = opts.cursor ? readCursor("agent_tasks", opts.cursor) : null;
  if (opts.cursor && !after) {
    return { error: INVALID_CURSOR_ERROR };
  }

  const workspaces = await allowedWorkspaces(actor);
  if (workspaces.length === 0) {
    return { ok: true, tasks: [], nextCursor: null };
  }
  const spaceIdLists = await Promise.all(
    workspaces.map((w) => actorAccessibleSpaceIds(actor, w.workspaceId))
  );
  const accessibleSpaceIds = [...new Set(spaceIdLists.flat())];
  if (accessibleSpaceIds.length === 0) {
    return { ok: true, tasks: [], nextCursor: null };
  }

  const conditions: SQL[] = [
    eq(taskAgentAssignee.agentId, agentId),
    inArray(space.id, accessibleSpaceIds),
    notDeleted(),
    eq(task.isArchived, false),
    eq(list.isArchived, false),
  ];
  if (!opts.includeCompleted) {
    conditions.push(ne(listStatus.type, "CLOSED"));
  }

  // Soonest due first; tasks without a date last (the same keyset as
  // listMyTasks, so a plain row comparison pages correctly).
  const sortEnd = sql`coalesce(${task.dueDateEnd}, date '9999-12-31')`;
  const sortStart = sql`coalesce(${task.dueDateStart}, date '9999-12-31')`;
  if (after) {
    conditions.push(
      sql`(${sortEnd}, ${sortStart}, ${task.id}) > (${after.e ?? "9999-12-31"}::date, ${after.s ?? "9999-12-31"}::date, ${after.id})`
    );
  }

  const pageSize = clampLimit(opts.limit);
  const fetched = await db
    .select({
      id: task.id,
      title: task.title,
      seqNumber: task.seqNumber,
      priority: task.priority,
      dueDateStart: task.dueDateStart,
      dueDateEnd: task.dueDateEnd,
      statusId: listStatus.id,
      statusName: listStatus.name,
      statusColor: listStatus.color,
      statusType: listStatus.type,
      listId: list.id,
      listName: list.name,
      spaceId: space.id,
      spaceName: space.name,
      spaceColor: space.color,
      spaceLogoEmoji: space.logoEmoji,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workingSince: taskAgentAssignee.workingSince,
      assigneeLastSeenAt: taskAgentAssignee.lastSeenAt,
    })
    .from(taskAgentAssignee)
    .innerJoin(task, eq(task.id, taskAgentAssignee.taskId))
    .innerJoin(listStatus, eq(task.statusId, listStatus.id))
    .innerJoin(list, eq(task.listId, list.id))
    .innerJoin(space, eq(list.spaceId, space.id))
    .innerJoin(workspace, eq(space.workspaceId, workspace.id))
    .where(and(...conditions))
    .orderBy(sortEnd, sortStart, asc(task.id))
    // One row more than the page, to know whether another page exists.
    .limit(pageSize + 1);
  const { items: rows, hasMore } = pageOf(fetched, pageSize);

  const taskIds = rows.map((r) => r.id);
  const tagRows =
    taskIds.length > 0
      ? await db
          .select({
            taskId: taskTag.taskId,
            tagId: tag.id,
            tagName: tag.name,
            tagColor: tag.color,
          })
          .from(taskTag)
          .innerJoin(tag, eq(taskTag.tagId, tag.id))
          .where(inArray(taskTag.taskId, taskIds))
      : [];
  const tagsByTask = new Map<
    string,
    { id: string; name: string; color: string }[]
  >();
  for (const t of tagRows) {
    const existing = tagsByTask.get(t.taskId) ?? [];
    existing.push({ id: t.tagId, name: t.tagName, color: t.tagColor });
    tagsByTask.set(t.taskId, existing);
  }

  const now = new Date();
  const tasks = rows.map((r) => ({
    id: r.id,
    title: r.title,
    seqNumber: r.seqNumber,
    priority: r.priority as MyTask["priority"],
    dueDateStart: r.dueDateStart,
    dueDateEnd: r.dueDateEnd,
    status: {
      id: r.statusId,
      name: r.statusName,
      color: r.statusColor,
      type: r.statusType as MyTask["status"]["type"],
    },
    list: { id: r.listId, name: r.listName },
    space: {
      id: r.spaceId,
      name: r.spaceName,
      color: r.spaceColor,
      logoEmoji: r.spaceLogoEmoji,
    },
    workspace: { id: r.workspaceId, name: r.workspaceName },
    tags: tagsByTask.get(r.id) ?? [],
    working:
      r.statusType !== "CLOSED" &&
      isWorkLive(r.assigneeLastSeenAt, r.workingSince, now),
  }));

  const last = tasks[tasks.length - 1];
  return {
    ok: true,
    tasks,
    nextCursor:
      hasMore && last
        ? encodeCursor("agent_tasks", {
            e: last.dueDateEnd,
            s: last.dueDateStart,
            id: last.id,
          })
        : null,
  };
}
