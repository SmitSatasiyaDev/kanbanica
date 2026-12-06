"use server";

import { eq, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { ADMIN_ROLE, USER_ROLE } from "@/config/platform";
import { session, user } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/authz";
import { db } from "@/lib/db";
import {
  AdminChangeError,
  assertAdminChangeAllowed,
} from "@/lib/orbit/admin-change-guard";
import { purgeUser, soleOwnedWorkspaces } from "@/lib/user-deletion";

export type OrbitUserActionResult = { error?: string };

// "layout" also refreshes /orbit/users/[id], not only the list.
function refreshUsers() {
  revalidatePath("/orbit/users", "layout");
}

// Every change to an admin account runs `assertAdminChangeAllowed` first in its
// transaction (live admin rows locked), so a refusal is reported and nothing
// is written or audited.
function refusal(error: unknown): OrbitUserActionResult {
  if (error instanceof AdminChangeError) {
    return { error: error.message };
  }
  throw error;
}

export async function setUserRoleAction(
  formData: FormData
): Promise<OrbitUserActionResult> {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const role = String(formData.get("role") ?? USER_ROLE);

  if (![ADMIN_ROLE, USER_ROLE].includes(role)) {
    return { error: "Choose a valid role." };
  }
  if (userId === admin.user.id && role !== ADMIN_ROLE) {
    return { error: "You can't remove your own admin role." };
  }

  try {
    await db.transaction(async (tx) => {
      await assertAdminChangeAllowed(tx, {
        actorId: admin.user.id,
        change: role === ADMIN_ROLE ? "promote" : "demote",
        targetId: userId,
      });
      await tx
        .update(user)
        .set({ role, updatedAt: new Date() })
        .where(eq(user.id, userId));
      if (role !== ADMIN_ROLE) {
        // A demoted admin may have opened sessions as other users. Those
        // sessions end with the role, not an hour later.
        await tx.delete(session).where(eq(session.impersonatedBy, userId));
      }
    });
  } catch (error) {
    return refusal(error);
  }

  await audit({
    action: "orbit.user_role_updated",
    actorEmail: admin.user.email,
    actorId: admin.user.id,
    description: `Updated user role to ${role}`,
    entityId: userId,
    entityType: "user",
    metadata: { role },
  });

  refreshUsers();
  return {};
}

export async function toggleUserBanAction(
  formData: FormData
): Promise<OrbitUserActionResult> {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const banned = String(formData.get("banned") ?? "false") === "true";

  if (userId === admin.user.id && banned) {
    return { error: "You can't ban your own account." };
  }

  // Better Auth only blocks session *creation* for banned users, so a ban must
  // also delete the target's existing sessions or they keep working until they
  // expire. That includes sessions the target opened as someone else
  // (`impersonated_by`). Same transaction: never a banned user with live
  // sessions.
  try {
    await db.transaction(async (tx) => {
      await assertAdminChangeAllowed(tx, {
        actorId: admin.user.id,
        change: banned ? "ban" : "unban",
        targetId: userId,
      });
      await tx
        .update(user)
        .set({
          banReason: banned ? "Disabled by Orbit admin" : null,
          banned,
          updatedAt: new Date(),
        })
        .where(eq(user.id, userId));

      if (banned) {
        await tx
          .delete(session)
          .where(
            or(eq(session.userId, userId), eq(session.impersonatedBy, userId))
          );
      }
    });
  } catch (error) {
    return refusal(error);
  }

  await audit({
    action: banned ? "orbit.user_banned" : "orbit.user_unbanned",
    actorEmail: admin.user.email,
    actorId: admin.user.id,
    description: banned ? "Banned user" : "Unbanned user",
    entityId: userId,
    entityType: "user",
  });

  refreshUsers();
  return {};
}

export async function deleteUserAction(
  userId: string
): Promise<OrbitUserActionResult> {
  const admin = await requireAdmin();

  if (userId === admin.user.id) {
    return { error: "You can't delete your own account from Orbit." };
  }

  const targetUser = await db
    .select({ email: user.email, id: user.id, image: user.image })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1)
    .then((r) => r[0] ?? null);
  if (!targetUser) {
    return { error: "User not found." };
  }

  const guardInput = {
    actorId: admin.user.id,
    change: "delete" as const,
    targetId: userId,
  };

  // An early check, before the avatar file is deleted: a refusal must not cost
  // a user who stays their picture. The locked re-check below is the real one.
  try {
    await assertAdminChangeAllowed(db, guardInput);
  } catch (error) {
    return refusal(error);
  }

  const soleOwned = await soleOwnedWorkspaces(userId);
  if (soleOwned.length > 0) {
    return {
      error:
        "This user is the sole owner of one or more workspaces. Transfer ownership to another member before deleting them.",
    };
  }

  try {
    await purgeUser(userId, targetUser.image, {
      beforeDelete: (tx) => assertAdminChangeAllowed(tx, guardInput),
    });
  } catch (error) {
    return refusal(error);
  }

  await audit({
    action: "orbit.user_deleted",
    actorEmail: admin.user.email,
    actorId: admin.user.id,
    description: `Deleted user ${targetUser.email}`,
    entityId: userId,
    entityType: "user",
  });

  refreshUsers();
  return {};
}
