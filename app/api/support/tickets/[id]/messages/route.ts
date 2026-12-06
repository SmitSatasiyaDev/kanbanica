import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { readJsonObject } from "@/lib/support/read-json-object";
import { replyToTicket } from "@/lib/support/tickets";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const read = await readJsonObject(req);
  if (!read.ok) {
    return read.response;
  }
  const { body: messageBody } = read.value;

  if (typeof messageBody !== "string" || !messageBody.trim()) {
    return NextResponse.json(
      { error: "Message body is required" },
      { status: 400 }
    );
  }
  if (messageBody.length > 5000) {
    return NextResponse.json(
      { error: "Message too long (max 5000 characters)" },
      { status: 400 }
    );
  }

  const result = await replyToTicket({
    ticketId: id,
    userId: session.user.id,
    userEmail: session.user.email,
    body: messageBody,
  });

  if ("error" in result) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json({ ok: true, wasReopened: result.wasReopened });
}
