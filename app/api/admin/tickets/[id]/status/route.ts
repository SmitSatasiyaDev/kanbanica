import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { supportTicket } from "@/db/schema";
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
  const { status } = read.value;

  if (
    typeof status !== "string" ||
    !["OPEN", "IN_PROGRESS", "CLOSED"].includes(status)
  ) {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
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

  const update: Record<string, unknown> = { status, updatedAt: new Date() };
  if (status === "CLOSED") {
    update.closedAt = new Date();
  }

  await db.update(supportTicket).set(update).where(eq(supportTicket.id, id));

  return NextResponse.json({ ok: true });
}
