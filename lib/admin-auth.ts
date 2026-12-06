import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { ADMIN_ROLE } from "@/config/platform";
import { user } from "@/db/schema";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";

export type LiveAdmin = { email: string; role: string; banned: boolean };

// The one live admin check. Re-reads role + banned + email from the user row
// rather than trusting the session object, so a demoted or banned admin loses
// access on the next request even if a session cache is ever turned back on.
// Returns null unless the user is an active platform admin. Used by
// getAdminSession() (API routes), requireAdmin() (pages, actions) and
// /post-auth (before it follows a return path into Orbit).
export async function liveAdminRow(userId: string): Promise<LiveAdmin | null> {
  const [fresh] = await db
    .select({ email: user.email, role: user.role, banned: user.banned })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (!fresh || fresh.banned || fresh.role !== ADMIN_ROLE) {
    return null;
  }
  return fresh;
}

// Returns the session if the user is a platform admin, otherwise returns null.
export async function getAdminSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return null;
  }

  if (!(await liveAdminRow(session.user.id))) {
    return null;
  }
  return session;
}
