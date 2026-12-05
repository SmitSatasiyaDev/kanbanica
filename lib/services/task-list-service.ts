import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import {
  list,
  listStatus,
  space,
  tag,
  task,
  taskAgentAssignee,
  taskAssignee,
  taskTag,
  user,
} from "@/db/schema";
import { SESSION_UNAVAILABLE_ERROR } from "@/lib/agent-sessions";
import { db } from "@/lib/db";
import type { Actor } from "@/lib/services/actor";
import { actorAgentId } from "@/lib/services/actor";
import { actorAccessibleSpaceIds } from "@/lib/services/actor-access";
import { loadAgentAssigneesByTask } from "@/lib/services/agent-assignment-service";
import {
  encodeCursor,
  INVALID_CURSOR_ERROR,
  pageOf,
  readCursor,
} from "@/lib/services/cursor";
import {
  epicIsVisibleSql,
  loadEpicSummaries,
  noEpicSql,
} from "@/lib/services/epic-service";
import {
  resolveListContext,
  resolveSpaceContext,
} from "@/lib/services/resource-context";
import { effectiveTaskSpaceId } from "@/lib/services/task-context";
import type { TaskServiceError } from "@/lib/services/task-service";
import {
  actorCanUseWorkspace,
  authorizeWithGate,
} from "@/lib/services/workspace-gate";
import type { StatusRole } from "@/lib/status-templates";
import type { TaskType } from "@/lib/task-types";
import { notDeleted } from "@/lib/task-visibility";

// `list_tasks`: one list, one project or a whole workspace, filtered and paged
// by keyset cursors. Read only. Every task read ANDs `notDeleted()` and stays
// inside the projects the actor can view (an agent: the ones it holds a grant
// on). The workspace scope has no dedicated index on purpose: it runs on
// `task_workspace_id_idx` plus a sort, and the list scope on `task_list_id_idx`.

export const LIST_TASKS_SCOPE_ERROR =
  "Give exactly one of workspaceId, projectId or listId.";
export const LIST_TASKS_POSITION_ERROR = "orderBy position needs listId.";
export const LIST_TASKS_ASSIGNEE_ERROR =
  "Use assigneeId or unassigned, not both.";
export const LIST_TASKS_UPDATED_SINCE_ERROR =
  "updatedSince must be an ISO date-time.";
export const DEFAULT_LIST_TASKS_LIMIT = 50;
export const MAX_LIST_TASKS_LIMIT = 200;

type StatusKind = "OPEN" | "ACTIVE" | "CLOSED";
type ListTasksOrder = "updated" | "created" | "position";

export type ListTasksFilters = {
  workspaceId?: string;
  projectId?: string;
  listId?: string;
  statusIds?: string[];
  statusTypes?: StatusKind[];
  statusRoles?: StatusRole[];
  types?: TaskType[];
  // An epic's id for its members, or "none" for cards with no epic (no pointer,
  // or a pointer to an epic that is trashed, not an epic or not visible).
  epicId?: string;
  parentTaskId?: string;
  includeSubtasks?: boolean;
  assigneeId?: string;
  unassigned?: boolean;
  agentAssigneeId?: string;
  tagNames?: string[];
  externalRef?: string;
  updatedSince?: string;
  includeArchived?: boolean;
  orderBy?: ListTasksOrder;
  limit?: number;
  cursor?: string;
};

export type TaskListItem = {
  id: string;
  seqNumber: number;
  title: string;
  type: TaskType;
  status: {
    id: string;
    name: string;
    type: StatusKind;
    role: StatusRole | null;
  } | null;
  priority: string;
  dueDateStart: string | null;
  dueDateEnd: string | null;
  externalRef: string | null;
  parentTaskId: string | null;
  project: { id: string; name: string };
  list: { id: string; name: string } | null;
  workspaceId: string;
  // The epic the card belongs to; null when it has none or the epic reads as
  // no epic for this viewer.
  epicId: string | null;
  tags: string[];
  assignees: { userId: string; name: string | null }[];
  agentAssignees: { id: string; name: string; working: boolean }[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
};

const DEFAULT_STATUS_TYPES: StatusKind[] = ["OPEN", "ACTIVE"];

// A status without an order sorts after every real one on the board.
const statusSort = sql<number>`coalesce(${listStatus.orderIndex}, 2147483647)`;

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_LIST_TASKS_LIMIT;
  }
  return Math.min(Math.max(Math.floor(value), 1), MAX_LIST_TASKS_LIMIT);
}

// An empty list means "no filter", never "match nothing".
function nonEmpty<T>(values: T[] | undefined): T[] | undefined {
  return values && values.length > 0 ? values : undefined;
}

// The keyset condition for a cursor of this order's kind, or null when the
// cursor is not one this order produced.
function keysetCondition(order: ListTasksOrder, raw: string): SQL | null {
  if (order === "updated") {
    const c = readCursor("tasks_updated", raw);
    return c
      ? sql`(${task.updatedAt}, ${task.id}) < (${c.u}::timestamptz, ${c.id})`
      : null;
  }
  if (order === "created") {
    const c = readCursor("tasks_created", raw);
    return c
      ? sql`(${task.createdAt}, ${task.id}) < (${c.c}::timestamptz, ${c.id})`
      : null;
  }
  const c = readCursor("tasks_position", raw);
  return c
    ? sql`(${statusSort}, ${task.orderIndex}, ${task.id}) > (${c.s}::int, ${c.o}::int, ${c.id})`
    : null;
}

const hasPersonAssignee = (userId: string) =>
  sql`${task.id} in (select ${taskAssignee.taskId} from ${taskAssignee} where ${taskAssignee.userId} = ${userId})`;

const hasAgentAssignee = (agentId: string) =>
  sql`${task.id} in (select ${taskAgentAssignee.taskId} from ${taskAgentAssignee} where ${taskAgentAssignee.agentId} = ${agentId})`;

const hasNoPersonAssignee = sql`not exists (select 1 from ${taskAssignee} where ${taskAssignee.taskId} = ${task.id})`;

const hasAnyTag = (workspaceId: string, loweredNames: string[]) =>
  sql`${task.id} in (select ${taskTag.taskId} from ${taskTag} inner join ${tag} on ${tag.id} = ${taskTag.tagId} where ${tag.workspaceId} = ${workspaceId} and lower(${tag.name}) in (${sql.join(
    loweredNames.map((name) => sql`${name}`),
    sql`, `
  )}))`;

export async function listTasks(
  actor: Actor,
  filters: ListTasksFilters
): Promise<
  | { ok: true; tasks: TaskListItem[]; nextCursor: string | null }
  | TaskServiceError
> {
  // 1. Validation, before any query.
  const scopes = [filters.workspaceId, filters.projectId, filters.listId];
  if (scopes.filter((id) => id).length !== 1) {
    return { error: LIST_TASKS_SCOPE_ERROR };
  }
  const order = filters.orderBy ?? "updated";
  if (order === "position" && !filters.listId) {
    return { error: LIST_TASKS_POSITION_ERROR };
  }
  if (filters.assigneeId && filters.unassigned) {
    return { error: LIST_TASKS_ASSIGNEE_ERROR };
  }
  let keyset: SQL | null = null;
  if (filters.cursor) {
    keyset = keysetCondition(order, filters.cursor);
    if (!keyset) {
      return { error: INVALID_CURSOR_ERROR };
    }
  }
  const agentAssigneeId =
    filters.agentAssigneeId === "me"
      ? actorAgentId(actor)
      : filters.agentAssigneeId;
  if (filters.agentAssigneeId === "me" && !agentAssigneeId) {
    return { error: SESSION_UNAVAILABLE_ERROR };
  }
  let updatedSince: Date | undefined;
  if (filters.updatedSince !== undefined) {
    updatedSince = new Date(filters.updatedSince);
    if (Number.isNaN(updatedSince.getTime())) {
      return { error: LIST_TASKS_UPDATED_SINCE_ERROR };
    }
  }

  // 2. Scope. The location always comes from the resource's own row.
  let workspaceId: string;
  let spaceIds: string[];
  const conditions: (SQL | undefined)[] = [];
  if (filters.listId) {
    const access = await authorizeWithGate(
      actor,
      await resolveListContext(filters.listId),
      "view"
    );
    if ("denied" in access) {
      return { error: "List not found" };
    }
    ({ workspaceId } = access.ctx);
    spaceIds = [access.ctx.spaceId];
    conditions.push(eq(task.listId, filters.listId));
  } else if (filters.projectId) {
    const access = await authorizeWithGate(
      actor,
      await resolveSpaceContext(filters.projectId),
      "view"
    );
    if ("denied" in access) {
      return { error: "Project not found" };
    }
    ({ workspaceId } = access.ctx);
    spaceIds = [access.ctx.spaceId];
  } else {
    workspaceId = filters.workspaceId as string;
    if (!(await actorCanUseWorkspace(actor, workspaceId))) {
      return { error: "Workspace not found" };
    }
    spaceIds = await actorAccessibleSpaceIds(actor, workspaceId);
    if (filters.includeArchived) {
      // The default set leaves archived projects out; asking for archived
      // tasks asks for their projects too. Same access rules (an agent: only
      // granted projects).
      spaceIds = [
        ...spaceIds,
        ...(await actorAccessibleSpaceIds(actor, workspaceId, true)),
      ];
    }
    if (spaceIds.length === 0) {
      return { ok: true, tasks: [], nextCursor: null };
    }
  }

  // The projects whose epics the actor may see. A workspace scope already has
  // them; a project or list scope reads them only when an epic is involved.
  let epicSpaceIds: string[] | undefined =
    filters.listId || filters.projectId ? undefined : spaceIds;
  const accessibleForEpics = async () => {
    epicSpaceIds ??= await actorAccessibleSpaceIds(actor, workspaceId);
    return epicSpaceIds;
  };

  // 3. Base conditions.
  conditions.push(
    eq(task.workspaceId, workspaceId),
    inArray(effectiveTaskSpaceId, spaceIds),
    notDeleted()
  );
  if (!filters.includeArchived) {
    conditions.push(
      eq(task.isArchived, false),
      or(isNull(task.listId), eq(list.isArchived, false))
    );
  }
  // A ref lookup also has to see subtasks and closed tasks: that is where a
  // duplicate lives after a retry.
  const lookingUpRef = filters.externalRef !== undefined;
  if (filters.parentTaskId) {
    conditions.push(eq(task.parentTaskId, filters.parentTaskId));
  } else if (!(filters.includeSubtasks ?? lookingUpRef)) {
    conditions.push(isNull(task.parentTaskId));
  }

  // 4. Status. Roles imply their own types, so they skip the default filter.
  const statusIds = nonEmpty(filters.statusIds);
  const statusRoles = nonEmpty(filters.statusRoles);
  if (statusIds) {
    conditions.push(inArray(task.statusId, statusIds));
  } else {
    const types =
      nonEmpty(filters.statusTypes) ??
      (statusRoles || lookingUpRef ? undefined : DEFAULT_STATUS_TYPES);
    if (types) {
      conditions.push(
        or(
          inArray(listStatus.type, types),
          types.includes("OPEN") ? isNull(task.statusId) : sql`false`
        )
      );
    }
  }
  if (statusRoles) {
    conditions.push(inArray(listStatus.role, statusRoles));
  }

  // 5. Other filters.
  const types = nonEmpty(filters.types);
  if (types) {
    conditions.push(inArray(task.type, types));
  }
  if (filters.epicId) {
    const visibleEpicSpaces = await accessibleForEpics();
    conditions.push(
      filters.epicId === "none"
        ? noEpicSql(visibleEpicSpaces)
        : and(
            eq(task.epicId, filters.epicId),
            epicIsVisibleSql(visibleEpicSpaces)
          )
    );
  }
  if (filters.assigneeId) {
    conditions.push(
      hasPersonAssignee(
        filters.assigneeId === "me" ? actor.userId : filters.assigneeId
      )
    );
  }
  if (filters.unassigned) {
    conditions.push(hasNoPersonAssignee);
  }
  if (agentAssigneeId) {
    conditions.push(hasAgentAssignee(agentAssigneeId));
  }
  const tagNames = nonEmpty(filters.tagNames);
  if (tagNames) {
    conditions.push(
      hasAnyTag(
        workspaceId,
        tagNames.map((name) => name.trim().toLowerCase())
      )
    );
  }
  if (lookingUpRef) {
    conditions.push(eq(task.externalRef, filters.externalRef as string));
  }
  if (updatedSince) {
    conditions.push(gte(task.updatedAt, updatedSince));
  }
  if (keyset) {
    conditions.push(keyset);
  }

  // 6 and 7. Joins, order and one row more than the page.
  const limit = clampLimit(filters.limit);
  const orderBy =
    order === "position"
      ? [asc(statusSort), asc(task.orderIndex), asc(task.id)]
      : [
          desc(order === "created" ? task.createdAt : task.updatedAt),
          desc(task.id),
        ];
  const found = await db
    .select({
      id: task.id,
      seqNumber: task.seqNumber,
      title: task.title,
      type: task.type,
      statusId: task.statusId,
      statusName: listStatus.name,
      statusType: listStatus.type,
      statusRole: listStatus.role,
      priority: task.priority,
      dueDateStart: task.dueDateStart,
      dueDateEnd: task.dueDateEnd,
      externalRef: task.externalRef,
      parentTaskId: task.parentTaskId,
      epicId: task.epicId,
      spaceId: space.id,
      spaceName: space.name,
      listId: list.id,
      listName: list.name,
      workspaceId: task.workspaceId,
      isArchived: task.isArchived,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      createdKey: sql<string>`${task.createdAt}::text`,
      updatedKey: sql<string>`${task.updatedAt}::text`,
      statusSort,
      orderIndex: task.orderIndex,
    })
    .from(task)
    .leftJoin(list, eq(task.listId, list.id))
    .leftJoin(listStatus, eq(task.statusId, listStatus.id))
    .innerJoin(space, eq(space.id, effectiveTaskSpaceId))
    .where(and(...conditions))
    .orderBy(...orderBy)
    .limit(limit + 1);

  const { items: page, hasMore } = pageOf(found, limit);
  if (page.length === 0) {
    return { ok: true, tasks: [], nextCursor: null };
  }

  // 8. Batch loads for the page: no query per task.
  const ids = page.map((row) => row.id);
  const [tagRows, assigneeRows, agentsByTask] = await Promise.all([
    db
      .select({ taskId: taskTag.taskId, name: tag.name })
      .from(taskTag)
      .innerJoin(tag, eq(tag.id, taskTag.tagId))
      .where(inArray(taskTag.taskId, ids))
      .orderBy(asc(tag.name)),
    db
      .select({
        taskId: taskAssignee.taskId,
        userId: taskAssignee.userId,
        name: user.name,
      })
      .from(taskAssignee)
      .innerJoin(user, eq(user.id, taskAssignee.userId))
      .where(inArray(taskAssignee.taskId, ids))
      .orderBy(asc(taskAssignee.createdAt), asc(taskAssignee.userId)),
    loadAgentAssigneesByTask(ids),
  ]);
  // Epics only when some card on the page has one; an epic the actor cannot
  // see reads as no epic.
  const epicIdsOnPage = page.flatMap((row) => (row.epicId ? [row.epicId] : []));
  const visibleEpics =
    epicIdsOnPage.length > 0
      ? await loadEpicSummaries(epicIdsOnPage, await accessibleForEpics())
      : new Map();
  const tagsByTask = new Map<string, string[]>();
  for (const row of tagRows) {
    tagsByTask.set(row.taskId, [
      ...(tagsByTask.get(row.taskId) ?? []),
      row.name,
    ]);
  }
  const assigneesByTask = new Map<
    string,
    { userId: string; name: string | null }[]
  >();
  for (const row of assigneeRows) {
    assigneesByTask.set(row.taskId, [
      ...(assigneesByTask.get(row.taskId) ?? []),
      { userId: row.userId, name: row.name },
    ]);
  }

  const tasks: TaskListItem[] = page.map((row) => ({
    id: row.id,
    seqNumber: row.seqNumber,
    title: row.title,
    type: row.type,
    status:
      row.statusId && row.statusName && row.statusType
        ? {
            id: row.statusId,
            name: row.statusName,
            type: row.statusType,
            role: row.statusRole ?? null,
          }
        : null,
    priority: row.priority,
    dueDateStart: row.dueDateStart,
    dueDateEnd: row.dueDateEnd,
    externalRef: row.externalRef,
    parentTaskId: row.parentTaskId,
    project: { id: row.spaceId, name: row.spaceName },
    list:
      row.listId && row.listName
        ? { id: row.listId, name: row.listName }
        : null,
    workspaceId: row.workspaceId,
    epicId: row.epicId && visibleEpics.has(row.epicId) ? row.epicId : null,
    tags: tagsByTask.get(row.id) ?? [],
    assignees: assigneesByTask.get(row.id) ?? [],
    agentAssignees: (agentsByTask.get(row.id) ?? []).map((a) => ({
      id: a.agentId,
      name: a.name,
      working: a.working?.live === true,
    })),
    archived: row.isArchived,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));

  const last = page[page.length - 1];
  let nextCursor: string | null = null;
  if (hasMore) {
    if (order === "position") {
      nextCursor = encodeCursor("tasks_position", {
        s: last.statusSort,
        o: last.orderIndex,
        id: last.id,
      });
    } else if (order === "created") {
      nextCursor = encodeCursor("tasks_created", {
        c: last.createdKey,
        id: last.id,
      });
    } else {
      nextCursor = encodeCursor("tasks_updated", {
        u: last.updatedKey,
        id: last.id,
      });
    }
  }
  return { ok: true, tasks, nextCursor };
}
