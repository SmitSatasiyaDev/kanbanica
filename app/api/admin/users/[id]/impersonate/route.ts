import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/admin-auth";
import { audit } from "@/lib/audit";
import { auth } from "@/lib/auth";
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
