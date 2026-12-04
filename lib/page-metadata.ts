import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { list, space, sprint } from "@/db/schema";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { canAccessSpace, getSpacePermission } from "@/lib/permissions";
import { resolveTaskContext } from "@/lib/services/task-context";

// Page titles for `generateMetadata`. generateMetadata runs outside the
// layouts' guards, so a name is read only after the caller is signed in and
// may see the resource. Each helper returns null (and reads nothing) otherwise;
// the page then falls back to its generic title.

async function sessionUserId(): Promise<string | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.id ?? null;
}

async function spaceName(
  workspaceId: string,
  spaceId: string
): Promise<string | null> {
  const [row] = await db
    .select({ name: space.name })
    .from(space)
    .where(and(eq(space.id, spaceId), eq(space.workspaceId, workspaceId)))
    .limit(1);
  return row?.name ?? null;
}

export async function spacePageTitle(
  workspaceId: string,
  spaceId: string
): Promise<string | null> {
  const userId = await sessionUserId();
  if (!(userId && (await canAccessSpace(userId, workspaceId, spaceId)))) {
    return null;
  }
  return await spaceName(workspaceId, spaceId);
}

export async function listPageTitle(
  workspaceId: string,
  spaceId: string,
  listId: string
): Promise<string | null> {
  const userId = await sessionUserId();
  if (!(userId && (await canAccessSpace(userId, workspaceId, spaceId)))) {
    return null;
  }
  const [row] = await db
    .select({ name: list.name })
    .from(list)
    .where(and(eq(list.id, listId), eq(list.spaceId, spaceId)))
    .limit(1);
  const spaceTitle = await spaceName(workspaceId, spaceId);
  if (!(row && spaceTitle)) {
    return null;
  }
  return `${row.name} · ${spaceTitle}`;
}

export async function sprintPageTitle(
  workspaceId: string,
  spaceId: string,
  sprintId: string
): Promise<string | null> {
  const userId = await sessionUserId();
  if (!(userId && (await canAccessSpace(userId, workspaceId, spaceId)))) {
    return null;
  }
  const [row] = await db
    .select({ name: sprint.name })
    .from(sprint)
    .where(and(eq(sprint.id, sprintId), eq(sprint.spaceId, spaceId)))
    .limit(1);
  const spaceTitle = await spaceName(workspaceId, spaceId);
  if (!(row && spaceTitle)) {
    return null;
  }
  return `${row.name} · ${spaceTitle}`;
}

export async function taskPageTitle(
  workspaceId: string,
  taskId: string
): Promise<string | null> {
  const userId = await sessionUserId();
  if (!userId) {
    return null;
  }
  const ctx = await resolveTaskContext(taskId);
  if (
    !ctx ||
    ctx.workspaceId !== workspaceId ||
    !(await canAccessSpace(userId, workspaceId, ctx.spaceId))
  ) {
    return null;
  }
  return ctx.title;
}

export async function spaceSettingsTitle(
  workspaceId: string,
  spaceId: string
): Promise<string | null> {
  const userId = await sessionUserId();
  if (
    !(
      userId &&
      (await getSpacePermission(userId, workspaceId, spaceId)) === "full_access"
    )
  ) {
    return null;
  }
  const name = await spaceName(workspaceId, spaceId);
  return name ? `${name} · Settings` : null;
}
