import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  activityLog,
  agent,
  list,
  listStatus,
  space,
  tag,
  task,
  taskAssignee,
  taskTag,
  user,
  workspace,
} from "@/db/schema";
import { DELETED_AGENT_LABEL, DELETED_USER_LABEL } from "@/lib/author";
import { db } from "@/lib/db";
import type { Actor } from "@/lib/services/actor";
import { actorAccessibleSpaceIds } from "@/lib/services/actor-access";
import {
  encodeCursor,
  INVALID_CURSOR_ERROR,
  pageOf,
  readCursor,
} from "@/lib/services/cursor";
import { allowedWorkspaces } from "@/lib/services/task-context";
import type { TaskServiceError } from "@/lib/services/task-service";
import type { StatusRole } from "@/lib/status-templates";
import type { TaskType } from "@/lib/task-types";
import { notDeleted } from "@/lib/task-visibility";

// The "waiting on owner" queue: what is waiting on a person to act. Derived,
// never stored. A task is in person P's queue when it sits in a status whose
// role is `waiting_on_owner`, and either P is a human assignee, or an agent
// acting for P made the latest move into that status. The move is read from
// activity_log, which every status write already feeds.

export type WaitingMover = {
  type: "human" | "agent";
  id: string;
  name: string;
};

export type WaitingTask = {
  id: string;
  seqNumber: number;
  title: string;
  type: TaskType;
  priority: "NONE" | "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  dueDateStart: string | null;
  dueDateEnd: string | null;
  status: {
    id: string;
    name: string;
    color: string;
    type: "OPEN" | "ACTIVE" | "CLOSED";
    role: StatusRole | null;
  };
  list: { id: string; name: string };
  space: {
    id: string;
    name: string;
    color: string | null;
    logoEmoji: string | null;
  };
  workspace: { id: string; name: string };
  tags: { id: string; name: string; color: string }[];
  waiting: {
    // When the wait began (ISO): the latest move into the current status, else
    // the task's last update.
    since: string;
    // The person is a human assignee of the task.
    assignedToMe: boolean;
    // Who made that move; null when no move row exists.
    movedBy: WaitingMover | null;
  };
};

const DEFAULT_WAITING_LIMIT = 50;
const MAX_WAITING_LIMIT = 200;

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_WAITING_LIMIT;
  }
  return Math.min(Math.max(Math.floor(value), 1), MAX_WAITING_LIMIT);
}

// A timestamp as epoch milliseconds in text form, so no precision is lost on
// the way through JavaScript and the cursor stays digits only.
const epochMs = (column: AnyPgColumn) =>
  sql<string>`floor(extract(epoch from ${column}) * 1000)::bigint::text`;

type Candidate = Awaited<ReturnType<typeof loadCandidates>>[number];

type Kept = {
  row: Candidate;
  mover: Awaited<ReturnType<typeof loadMovers>>[number] | null;
  // Epoch milliseconds, text.
  sinceMs: string;
};

// Tasks in a waiting_on_owner status that are live, in a project the actor
// may see, and in the person's queue: they are a human assignee, or the latest
// move into the current status was made by an agent acting for them. That is
// a `status_changed` row whose `to` is the current status, from the person's
// user id, with an agent id or a source of "mcp" (a personal token with no
// session). A `task_moved` row newer than that row ends the attribution: a
// list move writes no status_changed row, so the old one no longer says who
// put the task where it is now.
async function loadCandidates(actor: Actor, spaceIds: string[]) {
  const isAssignee = sql`exists (select 1 from ${taskAssignee} where ${taskAssignee.taskId} = ${task.id} and ${taskAssignee.userId} = ${actor.userId})`;
  const movedByMyAgent = sql`exists (
    select 1 from (
      select wl.user_id, wl.agent_id, wl.meta, wl.created_at
      from activity_log wl
      where wl.task_id = ${task.id}
        and wl.event_type = 'status_changed'
        and wl.meta->>'to' = ${task.statusId}
      order by wl.created_at desc, wl.id desc
      limit 1
    ) latest
    where latest.user_id = ${actor.userId}
      and (latest.agent_id is not null or latest.meta->>'source' = 'mcp')
      and not exists (select 1 from activity_log wm where wm.task_id = ${task.id} and wm.event_type = 'task_moved' and wm.created_at > latest.created_at)
  )`;
  return await db
    .select({
      id: task.id,
      title: task.title,
      seqNumber: task.seqNumber,
      type: task.type,
      priority: task.priority,
      dueDateStart: task.dueDateStart,
      dueDateEnd: task.dueDateEnd,
      statusId: listStatus.id,
      statusName: listStatus.name,
      statusColor: listStatus.color,
      statusType: listStatus.type,
      statusRole: listStatus.role,
      listId: list.id,
      listName: list.name,
      spaceId: space.id,
      spaceName: space.name,
      spaceColor: space.color,
      spaceLogoEmoji: space.logoEmoji,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      assignedToMe: sql<boolean>`${isAssignee}`,
      updatedMs: epochMs(task.updatedAt),
    })
    .from(task)
    .innerJoin(listStatus, eq(task.statusId, listStatus.id))
    .innerJoin(list, eq(task.listId, list.id))
    .innerJoin(space, eq(list.spaceId, space.id))
    .innerJoin(workspace, eq(space.workspaceId, workspace.id))
    .where(
      and(
        eq(listStatus.role, "waiting_on_owner"),
        inArray(space.id, spaceIds),
        notDeleted(),
        eq(task.isArchived, false),
        eq(list.isArchived, false),
        or(isAssignee, movedByMyAgent)
      )
    );
}

// The latest `status_changed` row of each task whose `meta.to` is the task's
// current status: the move that put it where it is, unless a list move
// (`task_moved`) came after it. One row per task. The task join repeats
// notDeleted() so a trashed task is never read.
async function loadMovers(taskIds: string[]) {
  return await db
    .selectDistinctOn([activityLog.taskId], {
      taskId: activityLog.taskId,
      userId: activityLog.userId,
      agentId: activityLog.agentId,
      source: sql<string | null>`${activityLog.meta}->>'source'`,
      createdMs: epochMs(activityLog.createdAt),
      userName: user.name,
      agentName: agent.name,
    })
    .from(activityLog)
    .innerJoin(
      task,
      and(
        eq(task.id, activityLog.taskId),
        sql`${activityLog.meta}->>'to' = ${task.statusId}`
      )
    )
    .leftJoin(user, eq(user.id, activityLog.userId))
    .leftJoin(agent, eq(agent.id, activityLog.agentId))
    .where(
      and(
        inArray(activityLog.taskId, taskIds),
        eq(activityLog.eventType, "status_changed"),
        notDeleted(),
        sql`not exists (select 1 from activity_log wm where wm.task_id = ${activityLog.taskId} and wm.event_type = 'task_moved' and wm.created_at > ${activityLog.createdAt})`
      )
    )
    .orderBy(
      activityLog.taskId,
      desc(activityLog.createdAt),
      desc(activityLog.id)
    );
}

// Steps 2-4 of the read model, shared by the list and the count: the tasks in
// the person's queue, decided in SQL, in no particular order.
async function findQueueTasks(
  actor: Actor,
  workspaceId: string | undefined
): Promise<Candidate[]> {
  const workspaces = await allowedWorkspaces(actor, workspaceId);
  if (workspaces.length === 0) {
    return [];
  }
  const spaceIdLists = await Promise.all(
    workspaces.map((w) => actorAccessibleSpaceIds(actor, w.workspaceId))
  );
  const spaceIds = [...new Set(spaceIdLists.flat())];
  if (spaceIds.length === 0) {
    return [];
  }

  return await loadCandidates(actor, spaceIds);
}

// The tasks in the person's queue with their mover and wait start, oldest
// wait first. The candidates are already the queue; the movers only say who
// moved each one and when.
async function loadQueue(
  actor: Actor,
  workspaceId: string | undefined
): Promise<Kept[]> {
  const candidates = await findQueueTasks(actor, workspaceId);
  if (candidates.length === 0) {
    return [];
  }
  const movers = await loadMovers(candidates.map((c) => c.id));
  const moverByTask = new Map(movers.map((m) => [m.taskId, m]));

  const kept: Kept[] = candidates.map((row) => {
    const mover = moverByTask.get(row.id) ?? null;
    return { row, mover, sinceMs: mover?.createdMs ?? row.updatedMs };
  });
  return kept.sort(
    (a, b) =>
      Number(a.sinceMs) - Number(b.sinceMs) ||
      (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0)
  );
}

function moverOf(mover: Kept["mover"]): WaitingMover | null {
  if (!mover) {
    return null;
  }
  if (mover.agentId) {
    return {
      type: "agent",
      id: mover.agentId,
      name: mover.agentName ?? DELETED_AGENT_LABEL,
    };
  }
  return {
    type: "human",
    id: mover.userId,
    name: mover.userName ?? DELETED_USER_LABEL,
  };
}

/**
 * What waits on the actor's person, across their workspaces (or the one given,
 * or the token's). "Me" is `actor.userId`, so an agent sees what waits on its
 * owner. Oldest wait first, then task id. `limit: null` returns everything
 * (the web page); otherwise 50 by default, at most 200.
 */
export async function listWaitingOnMe(
  actor: Actor,
  opts: { workspaceId?: string; limit?: number | null; cursor?: string }
): Promise<
  | { ok: true; tasks: WaitingTask[]; nextCursor: string | null }
  | TaskServiceError
> {
  const after = opts.cursor ? readCursor("waiting", opts.cursor) : null;
  if (opts.cursor && !after) {
    return { error: INVALID_CURSOR_ERROR };
  }

  let queue = await loadQueue(actor, opts.workspaceId);
  if (after) {
    const afterMs = Number(after.w);
    queue = queue.filter((k) => {
      const ms = Number(k.sinceMs);
      return ms > afterMs || (ms === afterMs && k.row.id > after.id);
    });
  }

  const pageSize = opts.limit === null ? null : clampLimit(opts.limit);
  const { items: page, hasMore } =
    pageSize === null
      ? { items: queue, hasMore: false }
      : pageOf(queue, pageSize);

  // Tags for the page only.
  const pageIds = page.map((k) => k.row.id);
  const tagRows =
    pageIds.length > 0
      ? await db
          .select({
            taskId: taskTag.taskId,
            tagId: tag.id,
            tagName: tag.name,
            tagColor: tag.color,
          })
          .from(taskTag)
          .innerJoin(tag, eq(taskTag.tagId, tag.id))
          .where(inArray(taskTag.taskId, pageIds))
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

  const tasks: WaitingTask[] = page.map(({ row: r, mover, sinceMs }) => ({
    id: r.id,
    seqNumber: r.seqNumber,
    title: r.title,
    type: r.type as TaskType,
    priority: r.priority as WaitingTask["priority"],
    dueDateStart: r.dueDateStart,
    dueDateEnd: r.dueDateEnd,
    status: {
      id: r.statusId,
      name: r.statusName,
      color: r.statusColor,
      type: r.statusType as WaitingTask["status"]["type"],
      role: r.statusRole,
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
    waiting: {
      since: new Date(Number(sinceMs)).toISOString(),
      assignedToMe: r.assignedToMe,
      movedBy: moverOf(mover),
    },
  }));

  const last = page[page.length - 1];
  return {
    ok: true,
    tasks,
    nextCursor:
      hasMore && last
        ? encodeCursor("waiting", { w: last.sinceMs, id: last.row.id })
        : null,
  };
}

// How many tasks listWaitingOnMe would return without a limit: the same set,
// without the movers and the tags.
export async function countWaitingOnMe(
  actor: Actor,
  opts: { workspaceId?: string } = {}
): Promise<number> {
  return (await findQueueTasks(actor, opts.workspaceId)).length;
}
