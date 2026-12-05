"use server";

import { createId } from "@paralleldrive/cuid2";
import { and, desc, eq, ilike, inArray, ne, notInArray, or } from "drizzle-orm";
import { headers } from "next/headers";
import { list, task, taskDependency } from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  canAccessSpace,
  checkSpaceAccess,
  getAccessibleSpaceIds,
} from "@/lib/permissions";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import {
  authorizeDependency,
  authorizeTask,
  deniedError,
  isDenied,
} from "@/lib/services/resource-context";
import {
  effectiveTaskSpaceId,
  resolveTaskContext,
  type TaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import { wouldCreateCycle } from "@/lib/task-dependency-cycle";
import { notDeleted } from "@/lib/task-visibility";

// `taskId` lets an open task detail view skip refetching for other tasks. The
// location comes from the task's own context, and the refresh also runs for
// tasks that have no list.
function revalidateTask(ctx: TaskContext) {
  void refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), {
    taskId: ctx.taskId,
  });
}

export async function addDependency(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  taskId: string,
  dependsOnTaskId: string
): Promise<{ dependencyId: string } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  // The task decides where this happens; the caller's workspace / space / list
  // are ignored.
  const access = await authorizeTask(session.user.id, taskId, "edit");
  if (isDenied(access)) {
    return deniedError(access, {
      notFound: "Task not found",
      forbidden: "Forbidden",
    });
  }
  const { ctx } = access;

  if (taskId === dependsOnTaskId) {
    return { error: "A task cannot depend on itself" };
  }

  // The target must exist and be visible to the caller (its title goes into
  // the activity log). Visibility is checked before the workspace match, so a
  // task the caller cannot see reads as "not found" whichever workspace it is
  // in and the error does not reveal that it exists.
  const target = await resolveTaskContext(dependsOnTaskId);
  if (
    !target ||
    (await checkSpaceAccess(
      session.user.id,
      target.workspaceId,
      target.spaceId,
      "view"
    )) !== "ok"
  ) {
    return { error: "Target task not found" };
  }
  if (target.workspaceId !== ctx.workspaceId) {
    return { error: "Cross-workspace dependencies are not allowed" };
  }

  // Check for existing dependency
  const [existing] = await db
    .select({ id: taskDependency.id })
    .from(taskDependency)
    .where(
      and(
        eq(taskDependency.taskId, taskId),
        eq(taskDependency.dependsOnTaskId, dependsOnTaskId)
      )
    )
    .limit(1);
  if (existing) {
    return { error: "This dependency already exists" };
  }

  // DFS cycle check
  if (await wouldCreateCycle(taskId, dependsOnTaskId)) {
    return {
      error: "Adding this dependency would create a circular reference",
    };
  }

  const depId = createId();
  await db.insert(taskDependency).values({
    id: depId,
    taskId,
    dependsOnTaskId,
    type: "BLOCKED_BY",
  });

  // `depends_on_task_title` is what describeEvent() renders; keep the id too.
  // The title goes in only for a target in the same project: everyone who can
  // open this task reads its feed, and the target's project may be closed to
  // some of them.
  await writeActivityLog(ctx.taskId, session.user.id, "dependency_added", {
    dependsOnTaskId,
    ...(target.spaceId === ctx.spaceId
      ? { depends_on_task_title: target.title }
      : {}),
  });
  revalidateTask(ctx);
  return { dependencyId: depId };
}

export async function removeDependency(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  dependencyId: string,
  _taskId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  // The dependency's own task decides where this happens; the caller's
  // workspace / space / list / task ids are ignored.
  const access = await authorizeDependency(
    session.user.id,
    dependencyId,
    "edit"
  );
  if (isDenied(access)) {
    return deniedError(access, {
      notFound: "Dependency not found",
      forbidden: "Forbidden",
    });
  }
  const { ctx } = access;

  const [dep] = await db
    .select({
      dependsOnTaskId: taskDependency.dependsOnTaskId,
      title: task.title,
      spaceId: effectiveTaskSpaceId,
    })
    .from(taskDependency)
    .leftJoin(task, eq(task.id, taskDependency.dependsOnTaskId))
    .leftJoin(list, eq(list.id, task.listId))
    .where(eq(taskDependency.id, ctx.dependencyId))
    .limit(1);

  await db
    .delete(taskDependency)
    .where(eq(taskDependency.id, ctx.dependencyId));

  // The blocker's title goes in only when it is in this task's project.
  await writeActivityLog(ctx.taskId, session.user.id, "dependency_removed", {
    dependsOnTaskId: dep?.dependsOnTaskId,
    ...(dep?.title && dep.spaceId === ctx.spaceId
      ? { depends_on_task_title: dep.title }
      : {}),
  });
  revalidateTask(ctx);
  return { ok: true };
}

// The most ids the picker may ask to leave out. A task has far fewer links.
const MAX_EXCLUDED_IDS = 200;

// Search tasks for dependency picker. `alsoExcludeTaskIds` are the tasks the
// picker already shows as linked: they are left out in SQL, before the limit,
// so a full page of linked tasks can't hide the ones that are still free.
export async function searchTasksForDependency(
  workspaceId: string,
  spaceId: string,
  query: string,
  excludeTaskId: string,
  alsoExcludeTaskIds: string[] = []
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const accessible = await canAccessSpace(
    session.user.id,
    workspaceId,
    spaceId
  );
  if (!accessible) {
    return { error: "Unauthorized" };
  }

  const select = {
    id: task.id,
    title: task.title,
    seqNumber: task.seqNumber,
    statusId: task.statusId,
    spaceId: task.spaceId,
    listId: task.listId,
  };

  // Only tasks in projects the caller can reach (a guest or member sees no
  // private project they were not added to).
  const accessibleSpaceIds = await getAccessibleSpaceIds(
    session.user.id,
    workspaceId
  );

  const leftOut = [
    ...new Set(
      alsoExcludeTaskIds
        .filter((id) => typeof id === "string" && id.length > 0)
        .slice(0, MAX_EXCLUDED_IDS)
    ),
  ];
  const notLeftOut =
    leftOut.length > 0 ? notInArray(task.id, leftOut) : undefined;

  // Empty query → offer the most recently updated tasks as a quick-pick list,
  // so a dependency can be added without typing.
  if (query.trim().length < 2) {
    const recent = await db
      .select(select)
      .from(task)
      .leftJoin(list, eq(task.listId, list.id))
      .where(
        and(
          eq(task.workspaceId, workspaceId),
          eq(task.isArchived, false),
          inArray(effectiveTaskSpaceId, accessibleSpaceIds),
          notDeleted(),
          notLeftOut
        )
      )
      .orderBy(desc(task.updatedAt))
      .limit(25);
    return { tasks: recent.filter((t) => t.id !== excludeTaskId).slice(0, 8) };
  }

  // The match runs in SQL, so a task is found however many newer ones there
  // are. `#12` and `12` also match the task number.
  const text = query.trim();
  const seqMatch = text.match(/^#?(\d{1,9})$/);
  const results = await db
    .select(select)
    .from(task)
    .leftJoin(list, eq(task.listId, list.id))
    .where(
      and(
        eq(task.workspaceId, workspaceId),
        eq(task.isArchived, false),
        inArray(effectiveTaskSpaceId, accessibleSpaceIds),
        notDeleted(),
        ne(task.id, excludeTaskId),
        notLeftOut,
        or(
          ilike(task.title, `%${escapeLike(text)}%`),
          seqMatch ? eq(task.seqNumber, Number(seqMatch[1])) : undefined
        )
      )
    )
    .orderBy(desc(task.updatedAt))
    .limit(10);

  return { tasks: results };
}

// A user's text as a literal inside an ILIKE pattern.
function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
