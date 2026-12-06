import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { ADMIN_ROLE } from "@/config/platform";
import { user } from "@/db/schema";
import { getAdminSession } from "@/lib/admin-auth";
import { audit } from "@/lib/audit";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

// Calling auth.api.impersonateUser from the server skips Better Auth's own
// origin check, so a cross-site POST is refused here. Requests without an
// Origin header (scripts, older clients) behave as before.
function isForeignOrigin(origin: string | null): boolean {
  if (origin === null) {
    return false;
  }
  try {
    return new URL(origin).origin !== new URL(env.APP_URL).origin;
  } catch {
    return true;
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (isForeignOrigin(req.headers.get("origin"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const adminSession = await getAdminSession();
  if (!adminSession) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  // These two refusals are made here as well as in Better Auth's config
  // (`allowImpersonatingAdmins: false`), so a later auth edit cannot quietly
  // allow them.
  if (id === adminSession.user.id) {
    return NextResponse.json(
      { error: "You can't impersonate your own account." },
      { status: 403 }
    );
  }
  const [target] = await db
    .select({ id: user.id, role: user.role })
    .from(user)
    .where(eq(user.id, id))
    .limit(1);
  if (!target) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }
  if (target.role === ADMIN_ROLE) {
    return NextResponse.json(
      { error: "Admins can't be impersonated." },
      { status: 403 }
    );
  }

  try {
    const { headers: authHeaders } = await auth.api.impersonateUser({
      body: { userId: id },
      headers: await headers(),
      returnHeaders: true,
    });

    await audit({
      action: "impersonation_started",
      actorId: adminSession.user.id,
      actorEmail: adminSession.user.email,
      entityType: "user",
      entityId: id,
      description: `Admin started impersonation of user ${id}`,
    });

    const res = NextResponse.json({ url: "/" });
    for (const cookie of authHeaders.getSetCookie()) {
      res.headers.append("set-cookie", cookie);
    }
    return res;
  } catch {
    return NextResponse.json(
      { error: "Failed to impersonate user" },
      { status: 500 }
    );
  }
}
