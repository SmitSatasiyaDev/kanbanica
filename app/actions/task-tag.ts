"use server";

import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, ilike } from "drizzle-orm";
import { headers } from "next/headers";
import { tag, taskTag } from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getWorkspaceMembership } from "@/lib/permissions";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import {
  authorizeTask,
  deniedError,
  isDenied,
  resolveTagContext,
} from "@/lib/services/resource-context";
import { taskRevalidatePaths } from "@/lib/services/task-context";
import { randomTagColor } from "@/lib/tags";

const TASK_DENIED = { notFound: "Task not found", forbidden: "Forbidden" };

export async function getWorkspaceTags(workspaceId: string) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  const tags = await db
    .select({ id: tag.id, name: tag.name, color: tag.color })
    .from(tag)
    .where(eq(tag.workspaceId, workspaceId))
    .orderBy(asc(tag.name));

  return { tags };
}

export async function createTag(
  workspaceId: string,
  name: string,
  color?: string
): Promise<
  { tag: { id: string; name: string; color: string } } | { error: string }
> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  const trimmed = name.trim();
  if (!trimmed) {
    return { error: "Tag name is required" };
  }

  // Check duplicate
  const [existing] = await db
    .select({ id: tag.id })
    .from(tag)
    .where(and(eq(tag.workspaceId, workspaceId), ilike(tag.name, trimmed)))
    .limit(1);
  if (existing) {
    return { error: "A tag with this name already exists" };
  }

  const tagColor = color ?? randomTagColor();
  const tagId = createId();

  await db.insert(tag).values({
    id: tagId,
    workspaceId,
    name: trimmed,
    color: tagColor,
  });

  return { tag: { id: tagId, name: trimmed, color: tagColor } };
}

// The task's location comes from the task row; the workspace / project / list
// ids the client sends are ignored. The tag must belong to the task's own
// workspace.
export async function addTaskTag(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  taskId: string,
  tagId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const access = await authorizeTask(session.user.id, taskId, "edit");
  if (isDenied(access)) {
    return deniedError(access, TASK_DENIED);
  }
  const { ctx } = access;

  const tagCtx = await resolveTagContext(tagId);
  if (!tagCtx || tagCtx.workspaceId !== ctx.workspaceId) {
    return { error: "Tag not found" };
  }

  await db
    .insert(taskTag)
    .values({ taskId: ctx.taskId, tagId: tagCtx.tagId })
    .onConflictDoNothing();

  await writeActivityLog(ctx.taskId, session.user.id, "tag_added", {
    tagName: tagCtx.name,
  });

  void refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), {
    taskId: ctx.taskId,
  });
  return { ok: true };
}

export async function deleteTag(
  workspaceId: string,
  tagId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  await db
    .delete(tag)
    .where(and(eq(tag.id, tagId), eq(tag.workspaceId, workspaceId)));

  return { ok: true };
}

// Same rules as addTaskTag.
export async function removeTaskTag(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  taskId: string,
  tagId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const access = await authorizeTask(session.user.id, taskId, "edit");
  if (isDenied(access)) {
    return deniedError(access, TASK_DENIED);
  }
  const { ctx } = access;

  const tagCtx = await resolveTagContext(tagId);
  if (!tagCtx || tagCtx.workspaceId !== ctx.workspaceId) {
    return { error: "Tag not found" };
  }

  await db
    .delete(taskTag)
    .where(
      and(eq(taskTag.taskId, ctx.taskId), eq(taskTag.tagId, tagCtx.tagId))
    );

  await writeActivityLog(ctx.taskId, session.user.id, "tag_removed", {
    tagName: tagCtx.name,
  });

  void refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), {
    taskId: ctx.taskId,
  });
  return { ok: true };
}
