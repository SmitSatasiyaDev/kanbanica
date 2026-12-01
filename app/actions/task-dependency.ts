"use server";

import { createId } from "@paralleldrive/cuid2";
import { and, desc, eq, inArray } from "drizzle-orm";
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
import { notDeleted } from "@/lib/task-visibility";

// `taskId` lets an open task detail view skip refetching for other tasks. The
// location comes from the task's own context, and the refresh also runs for
// tasks that have no list.
function revalidateTask(ctx: TaskContext) {
  void refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), {
    taskId: ctx.taskId,
  });
}

// DFS cycle detection: returns true if adding taskId -> dependsOnTaskId would create a cycle
async function wouldCreateCycle(
  taskId: string,
  dependsOnTaskId: string
): Promise<boolean> {
  const visited = new Set<string>();
  const queue = [dependsOnTaskId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === taskId) {
      return true;
    }
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    const deps = await db
      .select({ dependsOnTaskId: taskDependency.dependsOnTaskId })
      .from(taskDependency)
      .where(eq(taskDependency.taskId, current));

    queue.push(...deps.map((d) => d.dependsOnTaskId));
  }
  return false;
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
  await writeActivityLog(ctx.taskId, session.user.id, "dependency_added", {
    dependsOnTaskId,
    depends_on_task_title: target.title,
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
    })
    .from(taskDependency)
    .leftJoin(task, eq(task.id, taskDependency.dependsOnTaskId))
    .where(eq(taskDependency.id, ctx.dependencyId))
    .limit(1);

  await db
    .delete(taskDependency)
    .where(eq(taskDependency.id, ctx.dependencyId));

  await writeActivityLog(ctx.taskId, session.user.id, "dependency_removed", {
    dependsOnTaskId: dep?.dependsOnTaskId,
    depends_on_task_title: dep?.title ?? undefined,
  });
  revalidateTask(ctx);
  return { ok: true };
}

// Search tasks for dependency picker
export async function searchTasksForDependency(
  workspaceId: string,
  spaceId: string,
  query: string,
  excludeTaskId: string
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
          notDeleted()
        )
      )
      .orderBy(desc(task.updatedAt))
      .limit(25);
    return { tasks: recent.filter((t) => t.id !== excludeTaskId).slice(0, 8) };
  }

  const results = await db
    .select(select)
    .from(task)
    .leftJoin(list, eq(task.listId, list.id))
    .where(
      and(
        eq(task.workspaceId, workspaceId),
        eq(task.isArchived, false),
        inArray(effectiveTaskSpaceId, accessibleSpaceIds),
        notDeleted()
      )
    )
    .orderBy(desc(task.updatedAt))
    .limit(50);

  const filtered = results.filter(
    (t) =>
      t.id !== excludeTaskId &&
      (t.title.toLowerCase().includes(query.toLowerCase()) ||
        String(t.seqNumber).includes(query.replace("#", "")))
  );

  return { tasks: filtered.slice(0, 10) };
}
