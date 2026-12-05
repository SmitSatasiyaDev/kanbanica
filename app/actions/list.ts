"use server";

import { createId } from "@paralleldrive/cuid2";
import { and, eq, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import {
  checklist,
  checklistItem,
  list,
  listStatus,
  space,
  task,
  taskAssignee,
  taskDependency,
  taskLink,
  taskTag,
} from "@/db/schema";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  getAccessibleSpaceIds,
  getWorkspaceMembership,
} from "@/lib/permissions";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import { webActor } from "@/lib/services/actor";
import { actorAccessibleSpaceIds } from "@/lib/services/actor-access";
import { loadEpicSummaries } from "@/lib/services/epic-service";
import {
  createList as createListService,
  nextListOrderIndex,
} from "@/lib/services/project-create-service";
import {
  authorizeList,
  deniedError,
  isDenied,
  resolveListContext,
} from "@/lib/services/resource-context";
import {
  createStatus,
  deleteStatus,
  listStatuses,
  reorderStatuses,
  STATUS_ORDER_MISMATCH_ERROR,
  updateStatus,
} from "@/lib/services/status-service";
import type { StatusRole, StatusTemplateId } from "@/lib/status-templates";
import { normalizeRelatedPair } from "@/lib/task-links";
import { notDeleted } from "@/lib/task-visibility";
import { deleteStorageForTasks } from "@/lib/trash";
import { requireTaskCapacity } from "@/lib/workspace-limits";

// ── List CRUD ──────────────────────────────────────────────────────────────

export async function createList(
  _workspaceId: string,
  spaceId: string,
  data: {
    name: string;
    color?: string;
    description?: string;
    // The statuses the list starts with: a template, or the statuses of
    // another project's first list. Not both.
    statusTemplate?: StatusTemplateId;
    copyStatusesFrom?: string;
  }
): Promise<{ listId: string } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const res = await createListService(webActor(session), spaceId, data);
  if (!("ok" in res)) {
    return { error: res.error };
  }
  return { listId: res.listId };
}

export async function updateList(
  _workspaceId: string,
  _spaceId: string,
  listId: string,
  data: { name: string; color?: string | null; description?: string | null }
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const access = await authorizeList(session.user.id, listId, "full_access");
  if (isDenied(access)) {
    return deniedError(access, {
      notFound: "List not found",
      forbidden: "You need Full Access to edit lists",
    });
  }
  const { ctx } = access;

  const name = data.name.trim();
  if (!name) {
    return { error: "List name is required" };
  }

  await db
    .update(list)
    .set({
      name,
      color: data.color ?? null,
      description: data.description ?? null,
      updatedAt: new Date(),
    })
    .where(eq(list.id, ctx.listId));

  void refreshWorkspace(ctx.workspaceId);
  return { ok: true };
}

export async function archiveList(
  _workspaceId: string,
  _spaceId: string,
  listId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const access = await authorizeList(session.user.id, listId, "full_access");
  if (isDenied(access)) {
    return deniedError(access, {
      notFound: "List not found",
      forbidden: "You need Full Access to archive lists",
    });
  }
  const { ctx } = access;

  await db
    .update(list)
    .set({ isArchived: true, archivedAt: new Date(), updatedAt: new Date() })
    .where(eq(list.id, ctx.listId));

  void refreshWorkspace(ctx.workspaceId);
  return { ok: true };
}

export async function unarchiveList(
  _workspaceId: string,
  _spaceId: string,
  listId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const access = await authorizeList(session.user.id, listId, "full_access");
  if (isDenied(access)) {
    return deniedError(access, {
      notFound: "List not found",
      forbidden: "You need Full Access to unarchive lists",
    });
  }
  const { ctx } = access;

  await db
    .update(list)
    .set({ isArchived: false, archivedAt: null, updatedAt: new Date() })
    .where(eq(list.id, ctx.listId));

  void refreshWorkspace(ctx.workspaceId);
  return { ok: true };
}

export async function deleteList(
  _workspaceId: string,
  _spaceId: string,
  listId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  // Authorize against the list's own workspace before anything is deleted:
  // the storage delete below is irreversible.
  const ctx = await resolveListContext(listId);
  if (!ctx) {
    return { error: "List not found" };
  }
  const membership = await getWorkspaceMembership(
    session.user.id,
    ctx.workspaceId
  );
  if (
    !membership ||
    (membership.role !== "OWNER" && membership.role !== "ADMIN")
  ) {
    return { error: "Only Admin and Owner can permanently delete lists" };
  }

  // The cascade removes every task in the list — including ones in the Trash —
  // but never touches storage, so delete the files first.
  const tasks = await db
    .select({ id: task.id })
    .from(task)
    .where(eq(task.listId, ctx.listId));
  await deleteStorageForTasks(tasks.map((t) => t.id));

  await db.delete(list).where(eq(list.id, ctx.listId));

  void refreshWorkspace(ctx.workspaceId);
  return { ok: true };
}

// Options controlling what a Duplicate List operation copies. Everything
// except the two "keep" toggles defaults on; attachments and comments/activity
// are intentionally NOT part of this iteration (the modal shows them disabled).
export interface DuplicateListOptions {
  copyArchived: boolean;
  copyAssignees: boolean;
  copyChecklists: boolean;
  copyDependencies: boolean;
  copyDescriptions: boolean;
  copyDueDates: boolean;
  copyPriorities: boolean;
  copySubtasks: boolean;
  copyTags: boolean;
  copyTasks: boolean;
  keepCompleted: boolean;
  name: string;
}

const FULL_DUPLICATE_OPTIONS: Omit<DuplicateListOptions, "name"> = {
  copyTasks: true,
  copyDescriptions: true,
  copySubtasks: true,
  copyChecklists: true,
  copyDependencies: true,
  copyTags: true,
  copyAssignees: true,
  copyPriorities: true,
  copyDueDates: true,
  keepCompleted: true,
  copyArchived: true,
};

export async function duplicateList(
  _workspaceId: string,
  _spaceId: string,
  listId: string,
  options?: Partial<DuplicateListOptions>
): Promise<{ listId: string } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const access = await authorizeList(session.user.id, listId, "full_access");
  if (isDenied(access)) {
    return deniedError(access, {
      notFound: "List not found",
      forbidden: "You need Full Access to duplicate lists",
    });
  }
  const { ctx } = access;

  const [source] = await db
    .select()
    .from(list)
    .where(eq(list.id, ctx.listId));
  if (!source) {
    return { error: "List not found" };
  }

  const opts: DuplicateListOptions = {
    name: `${source.name} (Copy)`,
    ...FULL_DUPLICATE_OPTIONS,
    ...options,
  };

  const statuses = await db
    .select()
    .from(listStatus)
    .where(eq(listStatus.listId, listId))
    .orderBy(listStatus.orderIndex);

  const closedStatusIds = new Set(
    statuses.filter((s) => s.type === "CLOSED").map((s) => s.id)
  );

  // Load all tasks up front so both the top-level filter and the subtask
  // parent-membership check work off the same snapshot.
  const allTasks = opts.copyTasks
    ? await db
        .select()
        .from(task)
        .where(and(eq(task.listId, listId), notDeleted()))
    : [];

  const passesArchived = (t: (typeof allTasks)[number]) =>
    opts.copyArchived || !t.isArchived;
  const passesCompleted = (t: (typeof allTasks)[number]) =>
    opts.keepCompleted || !(t.statusId && closedStatusIds.has(t.statusId));

  const includedTopLevel = allTasks.filter(
    (t) => t.parentTaskId === null && passesArchived(t) && passesCompleted(t)
  );
  const includedIds = new Set(includedTopLevel.map((t) => t.id));

  // Subtasks come along regardless of their own completion state, but only
  // when their parent is being copied and (unless copying archived) not archived.
  const includedSubtasks = opts.copySubtasks
    ? allTasks.filter(
        (t) =>
          t.parentTaskId !== null &&
          includedIds.has(t.parentTaskId) &&
          passesArchived(t)
      )
    : [];

  const copiedTasks = [...includedTopLevel, ...includedSubtasks];
  const oldTaskIds = copiedTasks.map((t) => t.id);

  // A copied card keeps its epic: remapped when the epic is copied too, kept
  // when the epic stays outside the copy and the copier can open it, and cleared
  // otherwise.
  const copiedIdSet = new Set(oldTaskIds);
  const outsideEpicIds = copiedTasks.flatMap((t) =>
    t.epicId && !copiedIdSet.has(t.epicId) ? [t.epicId] : []
  );
  const keptOutsideEpics =
    outsideEpicIds.length > 0
      ? await loadEpicSummaries(
          outsideEpicIds,
          await actorAccessibleSpaceIds(webActor(session), ctx.workspaceId),
          { joinableOnly: true }
        )
      : new Map();
  // A copied epic that stays archived in the copy can't be joined either.
  const archivedCopies = new Set(
    copiedTasks
      .filter((t) => t.isArchived && opts.copyArchived)
      .map((t) => t.id)
  );

  const orderIndex = await nextListOrderIndex(ctx.spaceId);
  const newListId = createId();

  const duplicated = await db.transaction(async (tx) => {
    // Workspace task-limit gate for every task the copy will create
    // (all-or-nothing), then a contiguous block of seq numbers. Runs before any
    // insert so a rejected copy leaves no half-created list behind.
    let seqBase = 0;
    if (copiedTasks.length > 0) {
      const capacity = await requireTaskCapacity(
        tx,
        ctx.workspaceId,
        copiedTasks.length
      );
      if ("error" in capacity) {
        return capacity;
      }
      seqBase = capacity.seqBase;
    }

    await tx.insert(list).values({
      id: newListId,
      spaceId: ctx.spaceId,
      name: opts.name.trim() || `${source.name} (Copy)`,
      color: source.color,
      description: source.description,
      orderIndex,
      createdBy: session.user.id,
    });

    // Statuses first (task.statusId has an FK to listStatus).
    const statusMap = new Map<string, string>();
    if (statuses.length > 0) {
      await tx.insert(listStatus).values(
        statuses.map((s) => {
          const id = createId();
          statusMap.set(s.id, id);
          return {
            id,
            listId: newListId,
            name: s.name,
            color: s.color,
            type: s.type,
            dashboardCategory: s.dashboardCategory,
            orderIndex: s.orderIndex,
            role: s.role,
          };
        })
      );
    }

    if (copiedTasks.length === 0) {
      return null;
    }

    const taskMap = new Map<string, string>();
    for (const t of copiedTasks) {
      taskMap.set(t.id, createId());
    }
    // Remapped to the copied epic, or kept for an epic outside the copy.
    const copiedEpicId = (epicId: string): string | null => {
      if (copiedIdSet.has(epicId)) {
        return archivedCopies.has(epicId)
          ? null
          : (taskMap.get(epicId) ?? null);
      }
      return keptOutsideEpics.has(epicId) ? epicId : null;
    };

    await tx.insert(task).values(
      copiedTasks.map((t, i) => ({
        id: taskMap.get(t.id)!,
        seqNumber: seqBase + i + 1,
        workspaceId: ctx.workspaceId,
        spaceId: ctx.spaceId,
        listId: newListId,
        parentTaskId: t.parentTaskId
          ? (taskMap.get(t.parentTaskId) ?? null)
          : null,
        statusId: t.statusId ? (statusMap.get(t.statusId) ?? null) : null,
        title: t.title,
        type: t.type,
        // A ref is the original's own key: a copy gets none.
        externalRef: null,
        epicId: t.epicId ? copiedEpicId(t.epicId) : null,
        description: opts.copyDescriptions ? t.description : null,
        priority: opts.copyPriorities ? t.priority : ("NONE" as const),
        reporterId: t.reporterId,
        reporterAgentId: t.reporterAgentId,
        dueDateStart: opts.copyDueDates ? t.dueDateStart : null,
        dueDateEnd: opts.copyDueDates ? t.dueDateEnd : null,
        orderIndex: t.orderIndex,
        isArchived: opts.copyArchived ? t.isArchived : false,
        archivedAt: opts.copyArchived ? t.archivedAt : null,
      }))
    );

    if (opts.copyAssignees) {
      const rows = await tx
        .select()
        .from(taskAssignee)
        .where(inArray(taskAssignee.taskId, oldTaskIds));
      if (rows.length > 0) {
        await tx.insert(taskAssignee).values(
          rows.map((r) => ({
            taskId: taskMap.get(r.taskId)!,
            userId: r.userId,
          }))
        );
      }
    }

    if (opts.copyTags) {
      const rows = await tx
        .select()
        .from(taskTag)
        .where(inArray(taskTag.taskId, oldTaskIds));
      if (rows.length > 0) {
        // Tags are workspace-scoped — reuse the same tagId.
        await tx.insert(taskTag).values(
          rows.map((r) => ({
            taskId: taskMap.get(r.taskId)!,
            tagId: r.tagId,
          }))
        );
      }
    }

    if (opts.copyChecklists) {
      const checklists = await tx
        .select()
        .from(checklist)
        .where(inArray(checklist.taskId, oldTaskIds));
      if (checklists.length > 0) {
        const checklistMap = new Map<string, string>();
        await tx.insert(checklist).values(
          checklists.map((c) => {
            const id = createId();
            checklistMap.set(c.id, id);
            return {
              id,
              taskId: taskMap.get(c.taskId)!,
              name: c.name,
              orderIndex: c.orderIndex,
            };
          })
        );

        const items = await tx
          .select()
          .from(checklistItem)
          .where(
            inArray(
              checklistItem.checklistId,
              checklists.map((c) => c.id)
            )
          );
        if (items.length > 0) {
          await tx.insert(checklistItem).values(
            items.map((it) => ({
              id: createId(),
              checklistId: checklistMap.get(it.checklistId)!,
              title: it.title,
              isChecked: false,
              orderIndex: it.orderIndex,
            }))
          );
        }
      }
    }

    if (opts.copyDependencies) {
      const deps = await tx
        .select()
        .from(taskDependency)
        .where(inArray(taskDependency.taskId, oldTaskIds));
      // Keep only dependencies where both endpoints were copied.
      const remapped = deps.filter(
        (d) => taskMap.has(d.taskId) && taskMap.has(d.dependsOnTaskId)
      );
      if (remapped.length > 0) {
        await tx.insert(taskDependency).values(
          remapped.map((d) => ({
            id: createId(),
            taskId: taskMap.get(d.taskId)!,
            dependsOnTaskId: taskMap.get(d.dependsOnTaskId)!,
            type: d.type,
          }))
        );
      }

      // Related and duplicate links between two copied tasks come along with
      // the dependencies, under the same option. A link to a task outside the
      // copy is left out, and external links are not copied: they point at the
      // original's pull requests.
      const links = await tx
        .select()
        .from(taskLink)
        .where(inArray(taskLink.taskId, oldTaskIds));
      const copiedLinks = links.filter(
        (l) => taskMap.has(l.taskId) && taskMap.has(l.targetTaskId)
      );
      if (copiedLinks.length > 0) {
        await tx.insert(taskLink).values(
          copiedLinks.map((l) => {
            const from = taskMap.get(l.taskId)!;
            const to = taskMap.get(l.targetTaskId)!;
            // A related pair is stored once, the smaller id first. The new ids
            // can sort the other way round, so the pair is ordered again. A
            // duplicate keeps its direction: the task is the duplicate.
            const ends =
              l.kind === "relates_to"
                ? normalizeRelatedPair(from, to)
                : { taskId: from, targetTaskId: to };
            return {
              id: createId(),
              workspaceId: ctx.workspaceId,
              ...ends,
              kind: l.kind,
              createdBy: session.user.id,
            };
          })
        );
      }
    }
    return null;
  });
  if (duplicated) {
    return duplicated;
  }

  void refreshWorkspace(ctx.workspaceId);
  return { listId: newListId };
}

// Task counts for the Duplicate List modal summary. Counts every task in the
// list (including subtasks) bucketed by state; the dialog combines these with
// the current toggles to show "N tasks will be copied".
export async function getListTaskCounts(
  _workspaceId: string,
  _spaceId: string,
  listId: string
): Promise<
  | { activeOpen: number; activeCompleted: number; archived: number }
  | { error: string }
> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const access = await authorizeList(session.user.id, listId, "view");
  if (isDenied(access)) {
    return { error: "Unauthorized" };
  }

  const closedIds = new Set(
    (
      await db
        .select({ id: listStatus.id })
        .from(listStatus)
        .where(
          and(eq(listStatus.listId, listId), eq(listStatus.type, "CLOSED"))
        )
    ).map((s) => s.id)
  );

  const rows = await db
    .select({ statusId: task.statusId, isArchived: task.isArchived })
    .from(task)
    .where(and(eq(task.listId, listId), notDeleted()));

  let activeOpen = 0;
  let activeCompleted = 0;
  let archived = 0;
  for (const r of rows) {
    if (r.isArchived) {
      archived++;
    } else if (r.statusId && closedIds.has(r.statusId)) {
      activeCompleted++;
    } else {
      activeOpen++;
    }
  }

  return { activeOpen, activeCompleted, archived };
}

// ── Status management ──────────────────────────────────────────────────────

// The rules (permissions, unique names, last closed status, tasks still using a
// status) live in lib/services/status-service.ts, shared with the MCP tools.

export async function createListStatus(
  _workspaceId: string,
  _spaceId: string,
  listId: string,
  data: {
    name: string;
    color: string;
    type: "OPEN" | "ACTIVE" | "CLOSED";
    dashboardCategory?: "OPEN" | "WORKING" | "REVIEW" | "COMPLETED";
    role?: StatusRole | null;
  }
): Promise<{ statusId: string } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const res = await createStatus(webActor(session), listId, data);
  if ("error" in res) {
    return { error: res.error };
  }
  return { statusId: res.status.id };
}

// `roleCleared` is true when the type changed and the status's role did not fit
// the new type, so it was cleared.
export async function updateListStatus(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  statusId: string,
  data: {
    name?: string;
    color?: string;
    type?: "OPEN" | "ACTIVE" | "CLOSED";
    dashboardCategory?: "OPEN" | "WORKING" | "REVIEW" | "COMPLETED";
    role?: StatusRole | null;
  }
): Promise<{ ok: true; roleCleared: boolean } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const res = await updateStatus(webActor(session), statusId, data);
  if ("error" in res) {
    return { error: res.error };
  }
  return { ok: true, roleCleared: res.roleCleared };
}

export async function deleteListStatus(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  statusId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const res = await deleteStatus(webActor(session), statusId);
  if ("error" in res) {
    return { error: res.error };
  }
  return { ok: true };
}

export async function reorderListStatuses(
  _workspaceId: string,
  _spaceId: string,
  listId: string,
  orderedIds: string[]
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const res = await reorderStatuses(webActor(session), {
    listId,
    statusIds: orderedIds,
  });
  if ("error" in res) {
    // The settings page sends the ids it has on screen, so a mismatch means
    // another tab or a person changed the list. The MCP tool keeps the
    // service's own text, which tells an agent what to send.
    return {
      error:
        res.error === STATUS_ORDER_MISMATCH_ERROR
          ? "The statuses changed in another tab. The list has been refreshed — try again."
          : res.error,
    };
  }
  return { ok: true };
}

// ─── getWorkspaceLists ────────────────────────────────────────────────────────

export async function getWorkspaceLists(
  workspaceId: string,
  excludeListId: string
): Promise<
  | {
      spaces: {
        id: string;
        name: string;
        color: string | null;
        logoEmoji: string | null;
        lists: { id: string; name: string; color: string | null }[];
      }[];
    }
  | { error: string }
> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  // Only spaces the caller can open: a private space they are not in must not
  // leak its lists into the move/duplicate pickers.
  const accessibleSpaceIds = await getAccessibleSpaceIds(
    session.user.id,
    workspaceId
  );
  if (accessibleSpaceIds.length === 0) {
    return { spaces: [] };
  }

  const rows = await db
    .select({
      spaceId: space.id,
      spaceName: space.name,
      spaceColor: space.color,
      spaceLogoEmoji: space.logoEmoji,
      listId: list.id,
      listName: list.name,
      listColor: list.color,
    })
    .from(space)
    .innerJoin(
      list,
      and(eq(list.spaceId, space.id), eq(list.isArchived, false))
    )
    .where(
      and(
        eq(space.workspaceId, workspaceId),
        eq(space.isArchived, false),
        inArray(space.id, accessibleSpaceIds)
      )
    )
    .orderBy(space.name, list.name);

  const spaceMap = new Map<
    string,
    {
      id: string;
      name: string;
      color: string | null;
      logoEmoji: string | null;
      lists: { id: string; name: string; color: string | null }[];
    }
  >();
  for (const r of rows) {
    if (r.listId === excludeListId) {
      continue;
    }
    if (!spaceMap.has(r.spaceId)) {
      spaceMap.set(r.spaceId, {
        id: r.spaceId,
        name: r.spaceName,
        color: r.spaceColor,
        logoEmoji: r.spaceLogoEmoji,
        lists: [],
      });
    }
    spaceMap
      .get(r.spaceId)!
      .lists.push({ id: r.listId, name: r.listName, color: r.listColor });
  }

  return { spaces: [...spaceMap.values()].filter((s) => s.lists.length > 0) };
}

export async function getListStatuses(
  _workspaceId: string,
  _spaceId: string,
  listId: string
): Promise<
  | {
      id: string;
      name: string;
      color: string;
      type: "OPEN" | "ACTIVE" | "CLOSED";
      dashboardCategory: "OPEN" | "WORKING" | "REVIEW" | "COMPLETED";
      orderIndex: number;
      role: StatusRole | null;
    }[]
  | { error: string }
> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const res = await listStatuses(webActor(session), listId);
  if ("error" in res) {
    return { error: "Unauthorized" };
  }
  return res.statuses;
}
