import { and, eq, inArray } from "drizzle-orm";
import {
  channel,
  checklist,
  checklistItem,
  list,
  listStatus,
  space,
  sprint,
  tag,
  task,
  taskDependency,
  workspace,
} from "@/db/schema";
import { db } from "@/lib/db";
import { checkSpaceAccess, type SpaceLevel } from "@/lib/permissions";
import {
  effectiveTaskSpaceId,
  resolveTaskContext,
  type TaskContext,
} from "@/lib/services/task-context";
import { notDeleted } from "@/lib/task-visibility";

// Rule: derive a resource's location (workspace / space / list) from its own
// row and ignore any workspace, space or list id the caller sends. Resolvers
// only find where a resource lives; authorizers then check the user's space
// permission against that derived location.

export type SpaceRef = { workspaceId: string; spaceId: string };

export type SpaceContext = SpaceRef & {
  isArchived: boolean;
  isPrivate: boolean;
};

export type ListContext = SpaceRef & {
  listId: string;
  isArchived: boolean;
  spaceIsArchived: boolean;
};

// `isArchived` is the list's flag, `spaceIsArchived` the project's.
export type StatusContext = SpaceRef & {
  statusId: string;
  listId: string;
  name: string;
  type: "OPEN" | "ACTIVE" | "CLOSED";
  isArchived: boolean;
  spaceIsArchived: boolean;
};

export type SprintContext = SpaceRef & {
  sprintId: string;
  status: "PLANNED" | "ACTIVE" | "CLOSED";
};

export type ChecklistContext = TaskContext & { checklistId: string };

export type ChecklistItemContext = ChecklistContext & {
  itemId: string;
  isChecked: boolean;
};

export type DependencyContext = TaskContext & {
  dependencyId: string;
  dependsOnTaskId: string;
};

export type TagContext = { tagId: string; workspaceId: string; name: string };

export type ChannelContext = { channelId: string; workspaceId: string };

export type Denied = { denied: "not_found" | "forbidden" };

// ─── Resolvers (location only, no permission) ────────────────────────────────

// Drops `workspaceStatus` from a resolved row; null when the row is missing or
// its workspace is not ACTIVE (e.g. being deleted).
function activeRow<T extends { workspaceStatus: string }>(
  row: T | undefined
): Omit<T, "workspaceStatus"> | null {
  if (row?.workspaceStatus !== "ACTIVE") {
    return null;
  }
  const { workspaceStatus: _status, ...ctx } = row;
  return ctx;
}

export async function resolveSpaceContext(
  spaceId: string
): Promise<SpaceContext | null> {
  const [row] = await db
    .select({
      spaceId: space.id,
      workspaceId: space.workspaceId,
      isArchived: space.isArchived,
      isPrivate: space.isPrivate,
      workspaceStatus: workspace.status,
    })
    .from(space)
    .innerJoin(workspace, eq(space.workspaceId, workspace.id))
    .where(eq(space.id, spaceId))
    .limit(1);
  return activeRow(row);
}

export async function resolveListContext(
  listId: string
): Promise<ListContext | null> {
  const [row] = await db
    .select({
      listId: list.id,
      spaceId: list.spaceId,
      workspaceId: space.workspaceId,
      isArchived: list.isArchived,
      spaceIsArchived: space.isArchived,
      workspaceStatus: workspace.status,
    })
    .from(list)
    .innerJoin(space, eq(list.spaceId, space.id))
    .innerJoin(workspace, eq(space.workspaceId, workspace.id))
    .where(eq(list.id, listId))
    .limit(1);
  return activeRow(row);
}

export async function resolveStatusContext(
  statusId: string
): Promise<StatusContext | null> {
  const [row] = await db
    .select({
      statusId: listStatus.id,
      listId: listStatus.listId,
      spaceId: list.spaceId,
      workspaceId: space.workspaceId,
      name: listStatus.name,
      type: listStatus.type,
      isArchived: list.isArchived,
      spaceIsArchived: space.isArchived,
      workspaceStatus: workspace.status,
    })
    .from(listStatus)
    .innerJoin(list, eq(listStatus.listId, list.id))
    .innerJoin(space, eq(list.spaceId, space.id))
    .innerJoin(workspace, eq(space.workspaceId, workspace.id))
    .where(eq(listStatus.id, statusId))
    .limit(1);
  return activeRow(row);
}

export async function resolveSprintContext(
  sprintId: string
): Promise<SprintContext | null> {
  const [row] = await db
    .select({
      sprintId: sprint.id,
      spaceId: sprint.spaceId,
      workspaceId: space.workspaceId,
      status: sprint.status,
      workspaceStatus: workspace.status,
    })
    .from(sprint)
    .innerJoin(space, eq(sprint.spaceId, space.id))
    .innerJoin(workspace, eq(space.workspaceId, workspace.id))
    .where(eq(sprint.id, sprintId))
    .limit(1);
  return activeRow(row);
}

export async function resolveTagContext(
  tagId: string
): Promise<TagContext | null> {
  const [row] = await db
    .select({
      tagId: tag.id,
      workspaceId: tag.workspaceId,
      name: tag.name,
      workspaceStatus: workspace.status,
    })
    .from(tag)
    .innerJoin(workspace, eq(tag.workspaceId, workspace.id))
    .where(eq(tag.id, tagId))
    .limit(1);
  return activeRow(row);
}

export async function resolveChannelContext(
  channelId: string
): Promise<ChannelContext | null> {
  const [row] = await db
    .select({
      channelId: channel.id,
      workspaceId: channel.workspaceId,
      workspaceStatus: workspace.status,
    })
    .from(channel)
    .innerJoin(workspace, eq(channel.workspaceId, workspace.id))
    .where(eq(channel.id, channelId))
    .limit(1);
  return activeRow(row);
}

export async function resolveChecklistContext(
  checklistId: string
): Promise<ChecklistContext | null> {
  const [row] = await db
    .select({ checklistId: checklist.id, taskId: checklist.taskId })
    .from(checklist)
    .where(eq(checklist.id, checklistId))
    .limit(1);
  if (!row) {
    return null;
  }
  const ctx = await resolveTaskContext(row.taskId);
  if (!ctx) {
    return null;
  }
  return { ...ctx, checklistId: row.checklistId };
}

export async function resolveChecklistItemContext(
  itemId: string
): Promise<ChecklistItemContext | null> {
  const [row] = await db
    .select({
      itemId: checklistItem.id,
      checklistId: checklistItem.checklistId,
      taskId: checklist.taskId,
      isChecked: checklistItem.isChecked,
    })
    .from(checklistItem)
    .innerJoin(checklist, eq(checklistItem.checklistId, checklist.id))
    .where(eq(checklistItem.id, itemId))
    .limit(1);
  if (!row) {
    return null;
  }
  const ctx = await resolveTaskContext(row.taskId);
  if (!ctx) {
    return null;
  }
  return {
    ...ctx,
    checklistId: row.checklistId,
    itemId: row.itemId,
    isChecked: row.isChecked,
  };
}

export async function resolveDependencyContext(
  dependencyId: string
): Promise<DependencyContext | null> {
  const [row] = await db
    .select({
      dependencyId: taskDependency.id,
      taskId: taskDependency.taskId,
      dependsOnTaskId: taskDependency.dependsOnTaskId,
    })
    .from(taskDependency)
    .where(eq(taskDependency.id, dependencyId))
    .limit(1);
  if (!row) {
    return null;
  }
  const ctx = await resolveTaskContext(row.taskId);
  if (!ctx) {
    return null;
  }
  return {
    ...ctx,
    dependencyId: row.dependencyId,
    dependsOnTaskId: row.dependsOnTaskId,
  };
}

// ─── Authorizers ──────────────────────────────────────────────────────────────

async function authorize<T extends SpaceRef>(
  userId: string,
  ctx: T | null,
  minLevel: SpaceLevel
): Promise<{ ctx: T } | Denied> {
  if (!ctx) {
    return { denied: "not_found" };
  }
  const result = await checkSpaceAccess(
    userId,
    ctx.workspaceId,
    ctx.spaceId,
    minLevel
  );
  return result === "ok" ? { ctx } : { denied: result };
}

export async function authorizeSpace(
  userId: string,
  spaceId: string,
  minLevel: SpaceLevel
): Promise<{ ctx: SpaceContext } | Denied> {
  return authorize(userId, await resolveSpaceContext(spaceId), minLevel);
}

export async function authorizeList(
  userId: string,
  listId: string,
  minLevel: SpaceLevel
): Promise<{ ctx: ListContext } | Denied> {
  return authorize(userId, await resolveListContext(listId), minLevel);
}

export async function authorizeStatus(
  userId: string,
  statusId: string,
  minLevel: SpaceLevel
): Promise<{ ctx: StatusContext } | Denied> {
  return authorize(userId, await resolveStatusContext(statusId), minLevel);
}

export async function authorizeSprint(
  userId: string,
  sprintId: string,
  minLevel: SpaceLevel
): Promise<{ ctx: SprintContext } | Denied> {
  return authorize(userId, await resolveSprintContext(sprintId), minLevel);
}

export async function authorizeTask(
  userId: string,
  taskId: string,
  minLevel: SpaceLevel
): Promise<{ ctx: TaskContext } | Denied> {
  return authorize(userId, await resolveTaskContext(taskId), minLevel);
}

export async function authorizeChecklist(
  userId: string,
  checklistId: string,
  minLevel: SpaceLevel
): Promise<{ ctx: ChecklistContext } | Denied> {
  return authorize(
    userId,
    await resolveChecklistContext(checklistId),
    minLevel
  );
}

export async function authorizeChecklistItem(
  userId: string,
  itemId: string,
  minLevel: SpaceLevel
): Promise<{ ctx: ChecklistItemContext } | Denied> {
  return authorize(
    userId,
    await resolveChecklistItemContext(itemId),
    minLevel
  );
}

export async function authorizeDependency(
  userId: string,
  dependencyId: string,
  minLevel: SpaceLevel
): Promise<{ ctx: DependencyContext } | Denied> {
  return authorize(
    userId,
    await resolveDependencyContext(dependencyId),
    minLevel
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function isDenied<T>(r: { ctx: T } | Denied): r is Denied {
  return "denied" in r;
}

export function deniedError(
  d: Denied,
  messages: { notFound: string; forbidden: string }
): { error: string } {
  return {
    error: d.denied === "not_found" ? messages.notFound : messages.forbidden,
  };
}

// The subset of `taskIds` that live in `spaceId` (by the task's effective
// space) and are not in the Trash.
export async function taskIdsInSpace(
  taskIds: string[],
  spaceId: string
): Promise<string[]> {
  if (taskIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({ id: task.id })
    .from(task)
    .leftJoin(list, eq(task.listId, list.id))
    .where(
      and(
        inArray(task.id, taskIds),
        eq(effectiveTaskSpaceId, spaceId),
        notDeleted()
      )
    );
  return rows.map((r) => r.id);
}
