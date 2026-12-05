import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";
import {
  activityLog,
  agent,
  list,
  listStatus,
  space,
  task,
  taskAgentAssignee,
  user,
} from "@/db/schema";
import {
  AGENTS_DONE_CAP,
  AGENTS_DONE_WINDOW_DAYS,
  AGENTS_OVERVIEW_CAP,
  isSessionIdle,
  isWorkLive,
  WORK_LIVE_MS,
} from "@/lib/agent-limits";
import { authorDisplay } from "@/lib/author";
import { db } from "@/lib/db";
import type { Actor } from "@/lib/services/actor";
import { actorAccessibleSpaceIds } from "@/lib/services/actor-access";
import { effectiveTaskSpaceId } from "@/lib/services/task-context";
import { notDeleted } from "@/lib/task-visibility";

// Everything the Agents page shows, read-only. The caller authorizes the
// workspace; this module limits every task to the projects the viewer can open.

export type OverviewTask = {
  taskId: string;
  seqNumber: number;
  title: string;
  spaceId: string;
  spaceName: string;
  status: { name: string; color: string; type: string } | null;
  priority: string;
  dueDateEnd: string | null;
};

export type OverviewAgentRef = {
  agentId: string;
  name: string;
  session: boolean;
  // The named agent a session ran under, for "via <agent>".
  via: string | null;
  label: string | null;
  ended: boolean;
};

export type OverviewWorking = OverviewTask &
  OverviewAgentRef & {
    ownerUserId: string;
    since: string;
    lastSeenAt: string;
    note: string | null;
  };

export type OverviewAssigned = OverviewTask & {
  // The first agent on the task that has not ended leads: its owner groups the
  // row under "Everyone".
  ownerUserId: string;
  // Every distinct owner of the shown agents (lead first), so "Only mine" does
  // not drop a task the viewer's agent shares with someone else's.
  ownerUserIds: string[];
  agents: OverviewAgentRef[];
  workingNow: boolean;
};

export type OverviewDone = OverviewTask &
  OverviewAgentRef & { ownerUserId: string; doneAt: string };

export type OverviewOwner = {
  userId: string;
  name: string | null;
  image: string | null;
  isMe: boolean;
};

export type AgentsOverview = {
  owners: OverviewOwner[];
  working: OverviewWorking[];
  assigned: OverviewAssigned[];
  done: OverviewDone[];
};

// How many of the newest assignee rows the assigned list reads before it
// keeps each task once (at most AGENTS_OVERVIEW_CAP tasks).
const ASSIGNED_ROWS_SCAN = 2000;
// Agents shown per assigned task; the rest are ranked out in SQL.
const MAX_AGENTS_PER_TASK = 20;

const parentAgent = alias(agent, "parent_agent");

const taskColumns = {
  taskId: task.id,
  seqNumber: task.seqNumber,
  title: task.title,
  spaceId: space.id,
  spaceName: space.name,
  statusName: listStatus.name,
  statusColor: listStatus.color,
  statusType: listStatus.type,
  priority: task.priority,
  dueDateEnd: task.dueDateEnd,
};

const agentColumns = {
  agentId: agent.id,
  agentName: agent.name,
  agentKind: agent.kind,
  agentParentId: agent.parentAgentId,
  agentParentName: parentAgent.name,
  agentLabel: agent.label,
  agentEndedAt: agent.endedAt,
  agentLastSeenAt: agent.lastSeenAt,
};

type TaskRow = {
  taskId: string;
  seqNumber: number;
  title: string;
  spaceId: string;
  spaceName: string;
  statusName: string | null;
  statusColor: string | null;
  statusType: string | null;
  priority: string;
  dueDateEnd: string | null;
};

type AgentRow = {
  agentId: string | null;
  agentName: string | null;
  agentKind: string | null;
  agentParentId: string | null;
  agentParentName: string | null;
  agentLabel: string | null;
  agentEndedAt: Date | null;
  agentLastSeenAt: Date | null;
};

function toTask(r: TaskRow): OverviewTask {
  return {
    taskId: r.taskId,
    seqNumber: r.seqNumber,
    title: r.title,
    spaceId: r.spaceId,
    spaceName: r.spaceName,
    status:
      r.statusName !== null && r.statusColor !== null && r.statusType !== null
        ? { name: r.statusName, color: r.statusColor, type: r.statusType }
        : null,
    priority: r.priority,
    dueDateEnd: r.dueDateEnd,
  };
}

function toAgentRef(r: AgentRow, agentId: string, now: Date): OverviewAgentRef {
  const session = r.agentKind === "session";
  const display = authorDisplay({
    agentId,
    agentName: r.agentName,
    agentImage: null,
    userName: null,
    userImage: null,
    agentParentId: r.agentParentId,
    agentParentName: r.agentParentName,
  });
  return {
    agentId,
    name: display.name,
    session,
    via: display.via,
    label: r.agentLabel,
    ended:
      r.agentEndedAt !== null ||
      (session && isSessionIdle(r.agentLastSeenAt, now)),
  };
}

// The conditions every task read shares. `inArray` on the effective project
// covers tasks that have no list of their own (subtasks, sprint-created tasks).
function taskScope(workspaceId: string, spaceIds: string[]) {
  return [
    eq(task.workspaceId, workspaceId),
    inArray(effectiveTaskSpaceId, spaceIds),
    notDeleted(),
    eq(task.isArchived, false),
    // A task with no list stays; a task in an archived list is hidden.
    or(isNull(list.id), eq(list.isArchived, false)),
  ];
}

// A task with no status counts as open.
const statusNotClosed = () =>
  or(isNull(listStatus.type), ne(listStatus.type, "CLOSED"));

export async function getAgentsOverview(
  viewer: Actor,
  workspaceId: string,
  now: Date = new Date()
): Promise<AgentsOverview> {
  const viewerUserId = viewer.userId;
  const spaceIds = await actorAccessibleSpaceIds(viewer, workspaceId);
  if (spaceIds.length === 0) {
    return { owners: [], working: [], assigned: [], done: [] };
  }

  const [working, assignedTasks, done] = await Promise.all([
    loadWorking(workspaceId, spaceIds, now),
    loadAssignedTasks(workspaceId, spaceIds),
    loadDone(workspaceId, spaceIds, now),
  ]);
  const assigned = await attachAgents(assignedTasks, now);

  const owners = await loadOwners(viewerUserId, [
    ...working.map((w) => w.ownerUserId),
    ...assigned.map((a) => a.ownerUserId),
    ...done.map((d) => d.ownerUserId),
  ]);

  return { owners, working, assigned, done };
}

async function loadWorking(
  workspaceId: string,
  spaceIds: string[],
  now: Date
): Promise<OverviewWorking[]> {
  const liveSince = new Date(now.getTime() - WORK_LIVE_MS);
  const rows = await db
    .select({
      ...taskColumns,
      ...agentColumns,
      agentOwnerUserId: agent.ownerUserId,
      workingSince: taskAgentAssignee.workingSince,
      lastSeenAt: taskAgentAssignee.lastSeenAt,
      note: taskAgentAssignee.note,
    })
    .from(taskAgentAssignee)
    .innerJoin(task, eq(task.id, taskAgentAssignee.taskId))
    .leftJoin(list, eq(list.id, task.listId))
    .innerJoin(space, eq(space.id, effectiveTaskSpaceId))
    .leftJoin(listStatus, eq(listStatus.id, task.statusId))
    .innerJoin(agent, eq(agent.id, taskAgentAssignee.agentId))
    .leftJoin(parentAgent, eq(parentAgent.id, agent.parentAgentId))
    .where(
      and(
        eq(taskAgentAssignee.workspaceId, workspaceId),
        isNotNull(taskAgentAssignee.workingSince),
        gte(taskAgentAssignee.lastSeenAt, liveSince),
        isNull(agent.endedAt),
        ...taskScope(workspaceId, spaceIds),
        statusNotClosed()
      )
    )
    // The id breaks ties, so rows with the same start time keep their place
    // between refreshes.
    .orderBy(desc(taskAgentAssignee.workingSince), asc(taskAgentAssignee.id))
    .limit(AGENTS_OVERVIEW_CAP);

  // A claim with no last-seen time is never live (the SQL window needs one).
  return rows.flatMap((r) =>
    r.workingSince && r.lastSeenAt
      ? [
          {
            ...toTask(r),
            ...toAgentRef(r, r.agentId, now),
            ownerUserId: r.agentOwnerUserId,
            since: r.workingSince.toISOString(),
            lastSeenAt: r.lastSeenAt.toISOString(),
            note: r.note,
          },
        ]
      : []
  );
}

// Open tasks with at least one agent assignee, latest assignment first. Reads
// the newest ASSIGNED_ROWS_SCAN assignee rows (index on workspace, created_at
// desc), then keeps each task once, in order of first appearance.
async function loadAssignedTasks(
  workspaceId: string,
  spaceIds: string[]
): Promise<TaskRow[]> {
  const rows = await db
    .select(taskColumns)
    .from(taskAgentAssignee)
    .innerJoin(task, eq(task.id, taskAgentAssignee.taskId))
    .leftJoin(list, eq(list.id, task.listId))
    .innerJoin(space, eq(space.id, effectiveTaskSpaceId))
    .leftJoin(listStatus, eq(listStatus.id, task.statusId))
    .where(
      and(
        eq(taskAgentAssignee.workspaceId, workspaceId),
        ...taskScope(workspaceId, spaceIds),
        statusNotClosed()
      )
    )
    .orderBy(desc(taskAgentAssignee.createdAt), desc(task.id))
    .limit(ASSIGNED_ROWS_SCAN);

  const seen = new Set<string>();
  const tasks: TaskRow[] = [];
  for (const r of rows) {
    if (seen.has(r.taskId)) {
      continue;
    }
    seen.add(r.taskId);
    tasks.push(r);
    if (tasks.length === AGENTS_OVERVIEW_CAP) {
      break;
    }
  }
  return tasks;
}

async function attachAgents(
  tasks: TaskRow[],
  now: Date
): Promise<OverviewAssigned[]> {
  if (tasks.length === 0) {
    return [];
  }
  // Rank each task's assignee rows, live agents first then newest, so the
  // per-task cap never drops a live agent and every task keeps a row.
  const ranked = new QueryBuilder()
    .select({
      rowId: taskAgentAssignee.id,
      rn: sql<number>`row_number() over (partition by ${taskAgentAssignee.taskId} order by (${agent.endedAt} is null) desc, ${taskAgentAssignee.createdAt} desc, ${taskAgentAssignee.id} desc)`.as(
        "rn"
      ),
    })
    .from(taskAgentAssignee)
    .innerJoin(agent, eq(agent.id, taskAgentAssignee.agentId))
    .where(
      inArray(
        taskAgentAssignee.taskId,
        tasks.map((t) => t.taskId)
      )
    )
    .as("ranked");

  const rows = await db
    .select({
      taskId: taskAgentAssignee.taskId,
      ...agentColumns,
      agentOwnerUserId: agent.ownerUserId,
      workingSince: taskAgentAssignee.workingSince,
      lastSeenAt: taskAgentAssignee.lastSeenAt,
    })
    .from(taskAgentAssignee)
    .innerJoin(ranked, eq(ranked.rowId, taskAgentAssignee.id))
    .innerJoin(agent, eq(agent.id, taskAgentAssignee.agentId))
    .leftJoin(parentAgent, eq(parentAgent.id, agent.parentAgentId))
    .where(lte(ranked.rn, MAX_AGENTS_PER_TASK))
    .orderBy(asc(taskAgentAssignee.createdAt), asc(taskAgentAssignee.id));

  const byTask = new Map<string, typeof rows>();
  for (const r of rows) {
    const bucket = byTask.get(r.taskId);
    if (bucket) {
      bucket.push(r);
    } else {
      byTask.set(r.taskId, [r]);
    }
  }

  return tasks.flatMap((t) => {
    const taskRows = byTask.get(t.taskId);
    if (!taskRows?.length) {
      return [];
    }
    const agents = taskRows.map((r) => toAgentRef(r, r.agentId, now));
    const lead = taskRows.find((_, i) => !agents[i].ended) ?? taskRows[0];
    return [
      {
        ...toTask(t),
        ownerUserId: lead.agentOwnerUserId,
        ownerUserIds: [
          ...new Set([
            lead.agentOwnerUserId,
            ...taskRows.map((r) => r.agentOwnerUserId),
          ]),
        ],
        agents,
        workingNow: taskRows.some(
          (r) =>
            r.agentEndedAt === null &&
            isWorkLive(r.lastSeenAt, r.workingSince, now)
        ),
      },
    ];
  });
}

// Tasks now in a closed status whose latest status change in the window was
// made by an agent into that very status.
async function loadDone(
  workspaceId: string,
  spaceIds: string[],
  now: Date
): Promise<OverviewDone[]> {
  const since = new Date(
    now.getTime() - AGENTS_DONE_WINDOW_DAYS * 24 * 60 * 60 * 1000
  );
  // A later status change of any author means this one no longer decides.
  const noLaterStatusChange = sql`not exists (select 1 from ${activityLog} later where later.task_id = ${activityLog.taskId} and later.event_type = 'status_changed' and later.created_at > ${activityLog.createdAt})`;
  const rows = await db
    .select({
      ...taskColumns,
      ...agentColumns,
      agentId: activityLog.agentId,
      doneAt: activityLog.createdAt,
      doneByUserId: activityLog.userId,
    })
    .from(activityLog)
    .innerJoin(task, eq(task.id, activityLog.taskId))
    .leftJoin(list, eq(list.id, task.listId))
    .innerJoin(space, eq(space.id, effectiveTaskSpaceId))
    .innerJoin(listStatus, eq(listStatus.id, task.statusId))
    .leftJoin(agent, eq(agent.id, activityLog.agentId))
    .leftJoin(parentAgent, eq(parentAgent.id, agent.parentAgentId))
    .where(
      and(
        eq(activityLog.eventType, "status_changed"),
        isNotNull(activityLog.agentId),
        gte(activityLog.createdAt, since),
        eq(listStatus.type, "CLOSED"),
        sql`${activityLog.meta}->>'to' = ${task.statusId}`,
        noLaterStatusChange,
        ...taskScope(workspaceId, spaceIds)
      )
    )
    .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
    .limit(AGENTS_DONE_CAP);

  const seen = new Set<string>();
  const result: OverviewDone[] = [];
  for (const r of rows) {
    if (!r.agentId || seen.has(r.taskId)) {
      continue;
    }
    seen.add(r.taskId);
    result.push({
      ...toTask(r),
      ...toAgentRef(r, r.agentId, now),
      ownerUserId: r.doneByUserId,
      doneAt: r.doneAt.toISOString(),
    });
  }
  return result;
}

// One select over the distinct owners; the viewer first, then by name.
async function loadOwners(
  viewerUserId: string,
  ownerIds: string[]
): Promise<OverviewOwner[]> {
  const ids = [...new Set(ownerIds)];
  if (ids.length === 0) {
    return [];
  }
  const rows = await db
    .select({ id: user.id, name: user.name, image: user.image })
    .from(user)
    .where(inArray(user.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));

  return ids
    .map((id) => ({
      userId: id,
      name: byId.get(id)?.name ?? null,
      image: byId.get(id)?.image ?? null,
      isMe: id === viewerUserId,
    }))
    .sort((a, b) => {
      if (a.isMe !== b.isMe) {
        return a.isMe ? -1 : 1;
      }
      if ((a.name === null) !== (b.name === null)) {
        return a.name === null ? 1 : -1;
      }
      return (
        (a.name ?? "").localeCompare(b.name ?? "") ||
        a.userId.localeCompare(b.userId)
      );
    });
}
