"use server";

import { createId } from "@paralleldrive/cuid2";
import { eq, max } from "drizzle-orm";
import { headers } from "next/headers";
import { checklist, checklistItem } from "@/db/schema";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import {
  authorizeChecklist,
  authorizeChecklistItem,
  authorizeTask,
  deniedError,
  isDenied,
} from "@/lib/services/resource-context";
import {
  type TaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";

// Location always comes from the task row, never from the ids the caller sends.
function refreshTask(ctx: TaskContext) {
  void refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), {
    taskId: ctx.taskId,
  });
}

async function nextChecklistOrder(taskId: string) {
  const [row] = await db
    .select({ max: max(checklist.orderIndex) })
    .from(checklist)
    .where(eq(checklist.taskId, taskId));
  return (row?.max ?? 0) + 1000;
}

async function nextItemOrder(checklistId: string) {
  const [row] = await db
    .select({ max: max(checklistItem.orderIndex) })
    .from(checklistItem)
    .where(eq(checklistItem.checklistId, checklistId));
  return (row?.max ?? 0) + 1000;
}

// ─── Checklist CRUD ────────────────────────────────────────────────────────
// The workspace / space / list arguments are kept for API compatibility but are
// ignored: every action authorizes against the real location of the task,
// checklist or item it names.

export async function createChecklist(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  taskId: string,
  name: string
): Promise<{ checklistId: string } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const authz = await authorizeTask(session.user.id, taskId, "edit");
  if (isDenied(authz)) {
    return deniedError(authz, {
      notFound: "Task not found",
      forbidden: "Forbidden",
    });
  }
  const { ctx } = authz;

  const trimmed = name.trim();
  if (!trimmed) {
    return { error: "Checklist name is required" };
  }

  const checklistId = createId();
  await db.insert(checklist).values({
    id: checklistId,
    taskId: ctx.taskId,
    name: trimmed,
    orderIndex: await nextChecklistOrder(ctx.taskId),
  });

  refreshTask(ctx);
  return { checklistId };
}

export async function updateChecklist(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  checklistId: string,
  name: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const authz = await authorizeChecklist(session.user.id, checklistId, "edit");
  if (isDenied(authz)) {
    return deniedError(authz, {
      notFound: "Checklist not found",
      forbidden: "Forbidden",
    });
  }
  const { ctx } = authz;

  const trimmed = name.trim();
  if (!trimmed) {
    return { error: "Name is required" };
  }

  await db
    .update(checklist)
    .set({ name: trimmed, updatedAt: new Date() })
    .where(eq(checklist.id, ctx.checklistId));

  refreshTask(ctx);
  return { ok: true };
}

export async function deleteChecklist(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  checklistId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const authz = await authorizeChecklist(session.user.id, checklistId, "edit");
  if (isDenied(authz)) {
    return deniedError(authz, {
      notFound: "Checklist not found",
      forbidden: "Forbidden",
    });
  }
  const { ctx } = authz;

  await db.delete(checklist).where(eq(checklist.id, ctx.checklistId));

  refreshTask(ctx);
  return { ok: true };
}

// ─── Checklist Item CRUD ──────────────────────────────────────────────────

export async function addChecklistItem(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  checklistId: string,
  title: string
): Promise<{ itemId: string } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const authz = await authorizeChecklist(session.user.id, checklistId, "edit");
  if (isDenied(authz)) {
    return deniedError(authz, {
      notFound: "Checklist not found",
      forbidden: "Forbidden",
    });
  }
  const { ctx } = authz;

  const trimmed = title.trim();
  if (!trimmed) {
    return { error: "Item title is required" };
  }

  const itemId = createId();
  await db.insert(checklistItem).values({
    id: itemId,
    checklistId: ctx.checklistId,
    title: trimmed,
    orderIndex: await nextItemOrder(ctx.checklistId),
  });

  refreshTask(ctx);
  return { itemId };
}

export async function updateChecklistItem(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  itemId: string,
  title: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const authz = await authorizeChecklistItem(session.user.id, itemId, "edit");
  if (isDenied(authz)) {
    return deniedError(authz, {
      notFound: "Item not found",
      forbidden: "Forbidden",
    });
  }
  const { ctx } = authz;

  const trimmed = title.trim();
  if (!trimmed) {
    return { error: "Title is required" };
  }

  await db
    .update(checklistItem)
    .set({ title: trimmed, updatedAt: new Date() })
    .where(eq(checklistItem.id, ctx.itemId));

  refreshTask(ctx);
  return { ok: true };
}

export async function toggleChecklistItem(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  itemId: string
): Promise<{ isChecked: boolean } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const authz = await authorizeChecklistItem(session.user.id, itemId, "edit");
  if (isDenied(authz)) {
    return deniedError(authz, {
      notFound: "Item not found",
      forbidden: "Forbidden",
    });
  }
  const { ctx } = authz;

  const newChecked = !ctx.isChecked;
  await db
    .update(checklistItem)
    .set({
      isChecked: newChecked,
      checkedBy: newChecked ? session.user.id : null,
      checkedAt: newChecked ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(checklistItem.id, ctx.itemId));

  refreshTask(ctx);
  return { isChecked: newChecked };
}

export async function deleteChecklistItem(
  _workspaceId: string,
  _spaceId: string,
  _listId: string,
  itemId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const authz = await authorizeChecklistItem(session.user.id, itemId, "edit");
  if (isDenied(authz)) {
    return deniedError(authz, {
      notFound: "Item not found",
      forbidden: "Forbidden",
    });
  }
  const { ctx } = authz;

  await db.delete(checklistItem).where(eq(checklistItem.id, ctx.itemId));

  refreshTask(ctx);
  return { ok: true };
}
