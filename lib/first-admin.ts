import { and, eq, sql } from "drizzle-orm";
import { ADMIN_ROLE } from "@/config/platform";
import * as schema from "@/db/schema";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { DbTransaction } from "@/lib/workspace-limits";

/**
 * Name of the Postgres advisory lock that serializes every path that can
 * create the first platform admin (`/setup` and `AUTO_PROMOTE_FIRST_ADMIN`).
 */
export const FIRST_ADMIN_LOCK_NAME = "kanbanica:first-admin";

/**
 * Takes the first-admin advisory lock for the rest of the transaction. Call it
 * as the first statement, before counting users, so two concurrent bootstraps
 * cannot both see an empty or single-user table.
 */
export async function lockFirstAdminBootstrap(tx: DbTransaction): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${FIRST_ADMIN_LOCK_NAME}))`
  );
}

/**
 * Self-hosted bootstrap: promotes the very first user to platform (Orbit)
 * admin. Guarded to the first user ONLY (the count subquery makes concurrent
 * or later signups no-ops, and prevents silently promoting a new signup on a
 * running multi-user instance that lost its admin). Owner is assigned
 * separately via onboarding, so the first user ends up Owner + Admin. A
 * pre-seeded admin (create:admin) makes count > 1, so this correctly no-ops
 * and the CLI takes precedence. Returns true when the user was promoted.
 */
export async function promoteFirstUserIfAlone(user: {
  id: string;
  email: string;
}): Promise<boolean> {
  const promoted = await db.transaction(async (tx) => {
    await lockFirstAdminBootstrap(tx);

    const [row] = await tx
      .update(schema.user)
      .set({ role: ADMIN_ROLE, updatedAt: new Date() })
      .where(
        and(
          eq(schema.user.id, user.id),
          sql`(select count(*) from ${schema.user}) = 1`
        )
      )
      .returning({ id: schema.user.id });

    return row;
  });

  if (!promoted) {
    return false;
  }

  await audit({
    action: "user.first_admin_promoted",
    actorEmail: user.email,
    actorId: user.id,
    description:
      "First user auto-promoted to platform admin (self-hosted bootstrap)",
    entityId: user.id,
    entityType: "user",
  });

  return true;
}
