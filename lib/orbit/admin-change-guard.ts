import { and, eq } from "drizzle-orm";
import { ADMIN_ROLE } from "@/config/platform";
import { user } from "@/db/schema";
import type { db } from "@/lib/db";

// Anything with `select`: the db client or a transaction handle.
type Executor = Pick<typeof db, "select">;

export type AdminChange =
  | "demote"
  | "ban"
  | "delete"
  | "promote"
  | "unban";

// The change would remove an admin from the live set (role admin, not banned).
const REMOVES_ADMIN: readonly AdminChange[] = ["demote", "ban", "delete"];

/** A refusal with a message that is safe to show to the admin. */
export class AdminChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminChangeError";
  }
}

// The live admins (role admin, not banned), locked FOR NO KEY UPDATE in id
// order. Every caller takes these rows in the same order, so two of them cannot
// deadlock; one that waits sees the other's committed change when it resumes.
// NO KEY UPDATE conflicts with itself, with a role or ban UPDATE and with a
// user DELETE, which is all the guard needs. A plain FOR UPDATE would also
// block the FOR KEY SHARE lock a foreign-key insert takes, so an admin's
// sign-in (a session insert) would wait for the whole of a purge.
async function lockLiveAdmins(tx: Executor): Promise<{ id: string }[]> {
  return tx
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.role, ADMIN_ROLE), eq(user.banned, false)))
    .orderBy(user.id)
    .for("no key update");
}

const LAST_ADMIN_MESSAGE: Record<string, string> = {
  ban: "This is the last active admin. Make another user an admin before banning them.",
  delete:
    "This is the last active admin. Make another user an admin before deleting them.",
  demote:
    "This is the last active admin. Make another user an admin before removing this role.",
};

/**
 * Call as the first statement of the transaction that changes an admin
 * account's role, ban state or existence.
 *
 * It locks every live admin row (`FOR NO KEY UPDATE`, in id order so two callers
 * cannot deadlock). A second admin acting at the same moment waits for the
 * first to commit, then sees the new state: its own admin row no longer
 * matches, so it is refused. Without the lock, admins A and B demoting each
 * other at once would both pass their `requireAdmin` check and leave zero
 * admins.
 *
 * Refuses (throws AdminChangeError) when the target does not exist, when the
 * acting admin is no longer a live admin, and when the change would remove the
 * last live admin.
 */
export async function assertAdminChangeAllowed(
  tx: Executor,
  input: { actorId: string; targetId: string; change: AdminChange }
): Promise<void> {
  const liveAdmins = await lockLiveAdmins(tx);

  const [target] = await tx
    .select({ banned: user.banned, id: user.id, role: user.role })
    .from(user)
    .where(eq(user.id, input.targetId))
    .limit(1);

  if (!target) {
    throw new AdminChangeError("User not found.");
  }

  if (!liveAdmins.some((admin) => admin.id === input.actorId)) {
    throw new AdminChangeError(
      "Your admin access ended. Reload the page to sign in again."
    );
  }

  const targetIsLiveAdmin = liveAdmins.some((admin) => admin.id === target.id);
  if (
    REMOVES_ADMIN.includes(input.change) &&
    targetIsLiveAdmin &&
    liveAdmins.length === 1
  ) {
    throw new AdminChangeError(LAST_ADMIN_MESSAGE[input.change]);
  }
}

/**
 * For a user deleting their own account (`deleteAccountAction`): refuses when
 * they are the only live admin, so the instance is never left without one.
 * Locks the live admin rows like `assertAdminChangeAllowed`, but does not
 * require the user to be an admin: any user may delete their own account while
 * another admin remains.
 */
export async function assertNotLastAdminAccount(
  tx: Executor,
  userId: string
): Promise<void> {
  const liveAdmins = await lockLiveAdmins(tx);
  if (liveAdmins.length === 1 && liveAdmins[0].id === userId) {
    throw new AdminChangeError(
      "You are the only active admin. Make another user an admin before deleting your account."
    );
  }
}
