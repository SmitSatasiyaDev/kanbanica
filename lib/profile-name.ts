import { eq } from "drizzle-orm";
import { user } from "@/db/schema";
import { db } from "@/lib/db";
import { parseSafePath } from "@/lib/return-path";

/** A user "has a name" only if it's non-blank — signup can leave it as "". */
export function hasDisplayName(name: string | null | undefined): boolean {
  return !!name?.trim();
}

/**
 * Same-origin path guard for the post-profile redirect (no open redirects).
 * Uses parseSafePath, not safeReturnPath: the legitimate target here is
 * `/post-auth?next=...`, which safeReturnPath refuses.
 */
export function safeNextPath(next: string | null | undefined): string {
  return parseSafePath(next) ?? "/post-auth";
}

export function completeProfileUrl(next: string): string {
  return `/complete-profile?next=${encodeURIComponent(next)}`;
}

/**
 * Reads the name from the user row, not the session object, so a name the user
 * just saved counts at once. The session cookie cache is off today
 * (lib/auth.ts); this stays correct if a cache that could serve a stale, blank
 * name comes back.
 */
export async function userHasDisplayName(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ name: user.name })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return hasDisplayName(row?.name);
}
