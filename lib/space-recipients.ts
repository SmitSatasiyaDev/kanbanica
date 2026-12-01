import { and, eq } from "drizzle-orm";
import { space, spaceMember, workspaceMember } from "@/db/schema";
import { db } from "@/lib/db";

// Internal helper, not a server action: the caller must authorize first.

/**
 * Everyone who can ACCESS a Space — recipients for project-wide events (archive /
 * restore). Mirrors `getAccessibleSpaceIds`: owners/admins always, workspace members
 * for public spaces, and explicit `space_member` rows (guests + private-space members).
 * NOTE: public spaces usually have no explicit `space_member` rows, so we must derive
 * recipients from workspace membership, not just the `space_member` table.
 * A space outside `workspaceId` has no recipients.
 */
export async function spaceRecipientUserIds(
  workspaceId: string,
  spaceId: string
): Promise<string[]> {
  const [sp] = await db
    .select({ isPrivate: space.isPrivate })
    .from(space)
    .where(and(eq(space.id, spaceId), eq(space.workspaceId, workspaceId)))
    .limit(1);
  if (!sp) {
    return [];
  }
  const isPrivate = sp.isPrivate;

  const [members, explicit] = await Promise.all([
    db
      .select({ userId: workspaceMember.userId, role: workspaceMember.role })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          eq(workspaceMember.status, "ACTIVE")
        )
      ),
    db
      .select({ userId: spaceMember.userId })
      .from(spaceMember)
      .where(eq(spaceMember.spaceId, spaceId)),
  ]);

  const explicitIds = new Set(
    explicit.map((r) => r.userId).filter((id): id is string => id !== null)
  );
  const ids = new Set<string>();
  for (const m of members) {
    if (!m.userId) {
      continue;
    }
    if (m.role === "OWNER" || m.role === "ADMIN") {
      ids.add(m.userId);
    } else if (m.role === "MEMBER" && !isPrivate) {
      ids.add(m.userId);
    } else if (explicitIds.has(m.userId)) {
      ids.add(m.userId); // guest / private-space member
    }
  }
  return [...ids];
}
