import { and, eq } from "drizzle-orm";
import { space, spaceMember, workspaceMember } from "@/db/schema";
import { db } from "@/lib/db";

// ─── Permission level helpers ─────────────────────────────────────────────────

export type SpaceLevel = "view" | "edit" | "full_access";

// Result of `checkSpaceAccess`: "not_found" hides the space's existence,
// "forbidden" means the user can see the space but lacks the level.
export type SpaceAccess = "ok" | "not_found" | "forbidden";

const LEVEL_ORDER: Record<"view" | "edit" | "full_access", number> = {
  view: 0,
  edit: 1,
  full_access: 2,
};

// Returns true if `permission` satisfies the minimum level.
// full_access >= edit >= view
export function hasPermissionLevel(
  permission: "full_access" | "edit" | "view",
  minLevel: "view" | "edit" | "full_access"
): boolean {
  return LEVEL_ORDER[permission] >= LEVEL_ORDER[minLevel];
}

// True when the space exists and belongs to the given workspace.
export async function spaceInWorkspace(
  spaceId: string,
  workspaceId: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: space.id })
    .from(space)
    .where(and(eq(space.id, spaceId), eq(space.workspaceId, workspaceId)))
    .limit(1);
  return !!row;
}

// Returns the user's effective space permission level, or null if they have no access.
// Owner/Admin always return "full_access" even without a SpaceMember record.
// Null as well when the space does not belong to `workspaceId`: membership in
// one workspace never grants access to another workspace's space.
export async function getSpacePermission(
  userId: string,
  workspaceId: string,
  spaceId: string
): Promise<"full_access" | "edit" | "view" | null> {
  const membership = await getWorkspaceMembership(userId, workspaceId);
  if (!membership) {
    return null;
  }

  if (!(await spaceInWorkspace(spaceId, workspaceId))) {
    return null;
  }

  if (membership.role === "OWNER" || membership.role === "ADMIN") {
    return "full_access";
  }

  const [sm] = await db
    .select({ permission: spaceMember.permission })
    .from(spaceMember)
    .where(
      and(eq(spaceMember.spaceId, spaceId), eq(spaceMember.userId, userId))
    )
    .limit(1);

  if (!sm) {
    return null;
  }

  // Map DB enum values (FULL_ACCESS / EDIT / VIEW) to lowercase union
  const map: Record<string, "full_access" | "edit" | "view"> = {
    FULL_ACCESS: "full_access",
    EDIT: "edit",
    VIEW: "view",
  };
  return map[sm.permission] ?? null;
}

// Returns { error, status } if the user does not have at least the required permission level.
// For private spaces with no access, returns status 404 to avoid leaking existence.
// Returns null if access is granted.
export async function requireSpacePermission(
  userId: string,
  workspaceId: string,
  spaceId: string,
  minLevel: "view" | "edit" | "full_access"
): Promise<{ error: string; status: number } | null> {
  const permission = await getSpacePermission(userId, workspaceId, spaceId);

  if (permission === null) {
    // No access — check if space is private to decide 404 vs 403
    const [spaceRow] = await db
      .select({ isPrivate: space.isPrivate })
      .from(space)
      .where(and(eq(space.id, spaceId), eq(space.workspaceId, workspaceId)))
      .limit(1);

    if (!spaceRow || spaceRow.isPrivate) {
      return { error: "Not found", status: 404 };
    }
    return { error: "Forbidden", status: 403 };
  }

  if (!hasPermissionLevel(permission, minLevel)) {
    return { error: "Forbidden", status: 403 };
  }

  return null;
}

// ─── Workspace membership ─────────────────────────────────────────────────────

export async function getWorkspaceMembership(
  userId: string,
  workspaceId: string
) {
  const [membership] = await db
    .select()
    .from(workspaceMember)
    .where(
      and(
        eq(workspaceMember.workspaceId, workspaceId),
        eq(workspaceMember.userId, userId),
        eq(workspaceMember.status, "ACTIVE")
      )
    )
    .limit(1);
  return membership ?? null;
}

export async function getAccessibleSpaceIds(
  userId: string,
  workspaceId: string,
  archivedOnly = false
): Promise<string[]> {
  const membership = await getWorkspaceMembership(userId, workspaceId);
  if (!membership) {
    return [];
  }

  const archivedFilter = eq(space.isArchived, archivedOnly);

  // Owner/Admin see all spaces
  if (membership.role === "OWNER" || membership.role === "ADMIN") {
    const spaces = await db
      .select({ id: space.id })
      .from(space)
      .where(and(eq(space.workspaceId, workspaceId), archivedFilter));
    return spaces.map((s) => s.id);
  }

  // Guest: only explicitly-joined spaces
  if (membership.role === "GUEST") {
    const memberships = await db
      .select({ spaceId: spaceMember.spaceId })
      .from(spaceMember)
      .innerJoin(space, eq(spaceMember.spaceId, space.id))
      .where(
        and(
          eq(spaceMember.userId, userId),
          eq(space.workspaceId, workspaceId),
          archivedFilter
        )
      );
    return memberships.map((m) => m.spaceId);
  }

  // Member: public spaces + private spaces they are explicitly in
  const [publicSpaces, privateAccess] = await Promise.all([
    db
      .select({ id: space.id })
      .from(space)
      .where(
        and(
          eq(space.workspaceId, workspaceId),
          archivedFilter,
          eq(space.isPrivate, false)
        )
      ),
    db
      .select({ spaceId: spaceMember.spaceId })
      .from(spaceMember)
      .innerJoin(space, eq(spaceMember.spaceId, space.id))
      .where(
        and(
          eq(spaceMember.userId, userId),
          eq(space.workspaceId, workspaceId),
          archivedFilter,
          eq(space.isPrivate, true)
        )
      ),
  ]);

  const ids = new Set([
    ...publicSpaces.map((s) => s.id),
    ...privateAccess.map((m) => m.spaceId),
  ]);
  return [...ids];
}

export async function canAccessSpace(
  userId: string,
  workspaceId: string,
  spaceId: string
): Promise<boolean> {
  const ids = await getAccessibleSpaceIds(userId, workspaceId);
  return ids.includes(spaceId);
}

// ─── Action-level access guards ───────────────────────────────────────────────
// Shared by the task actions and the time-tracking actions. Each returns
// `{ error }` when access is denied, or `null` when granted.

// Requires at least "edit" permission — creates, updates, tags, time tracking, etc.
export async function requireEditAccess(
  userId: string,
  workspaceId: string,
  spaceId: string
): Promise<{ error: string } | null> {
  const permission = await getSpacePermission(userId, workspaceId, spaceId);
  if (permission === null) {
    return { error: "Forbidden" };
  }
  if (!hasPermissionLevel(permission, "edit")) {
    return { error: "Forbidden" };
  }
  return null;
}

// Requires "full_access" permission on the space.
export async function requireFullAccess(
  userId: string,
  workspaceId: string,
  spaceId: string
): Promise<{ error: string } | null> {
  const permission = await getSpacePermission(userId, workspaceId, spaceId);
  if (permission === null) {
    return { error: "Forbidden" };
  }
  if (!hasPermissionLevel(permission, "full_access")) {
    return { error: "Forbidden" };
  }
  return null;
}

// Three-way access check. "ok" when the user holds at least `minLevel`
// (a public-space member without a space_member row may still view);
// "forbidden" when the user can see the space but holds a lower level;
// "not_found" when the space is invisible to them, so its existence is not leaked.
export async function checkSpaceAccess(
  userId: string,
  workspaceId: string,
  spaceId: string,
  minLevel: SpaceLevel
): Promise<SpaceAccess> {
  const permission = await getSpacePermission(userId, workspaceId, spaceId);
  if (permission !== null) {
    return hasPermissionLevel(permission, minLevel) ? "ok" : "forbidden";
  }
  const visible = await canAccessSpace(userId, workspaceId, spaceId);
  if (visible && minLevel === "view") {
    return "ok";
  }
  return visible ? "forbidden" : "not_found";
}

// Requires at least "view" permission — reads, activity, comments.
export async function requireViewAccess(
  userId: string,
  workspaceId: string,
  spaceId: string
): Promise<{ error: string } | null> {
  const accessible = await canAccessSpace(userId, workspaceId, spaceId);
  if (!accessible) {
    return { error: "Forbidden" };
  }
  return null;
}
