import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { supportTicket, user } from "@/db/schema";
import { ADMIN_ROLE } from "@/config/platform";
import { getAdminSession } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { readJsonObject } from "@/lib/support/read-json-object";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const read = await readJsonObject(req);
  if (!read.ok) {
    return read.response;
  }
  const { adminId } = read.value;

  if (typeof adminId !== "string" || !adminId.trim()) {
    return NextResponse.json({ error: "adminId is required" }, { status: 400 });
  }

  const ticket = await db
    .select({ id: supportTicket.id })
    .from(supportTicket)
    .where(eq(supportTicket.id, id))
    .limit(1)
    .then((r) => r[0] ?? null);
  if (!ticket) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // The target must be a live admin, the same test getAdminSession applies.
  const assignee = await db
    .select({ id: user.id, role: user.role, banned: user.banned })
    .from(user)
    .where(eq(user.id, adminId))
    .limit(1)
    .then((r) => r[0] ?? null);
  if (!assignee || assignee.banned || assignee.role !== ADMIN_ROLE) {
    return NextResponse.json(
      { error: "adminId must be an existing admin" },
      { status: 400 }
    );
  }

  await db
    .update(supportTicket)
    .set({ assignedTo: assignee.id, updatedAt: new Date() })
    .where(eq(supportTicket.id, id));

  return NextResponse.json({ ok: true });
}
