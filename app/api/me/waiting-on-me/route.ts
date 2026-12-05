import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { webActor } from "@/lib/services/actor";
import { countWaitingOnMe } from "@/lib/services/waiting-queue";

// How many tasks wait on the signed-in person, across all their workspaces.
// Powers the sidebar badge on My Tasks.
export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const count = await countWaitingOnMe(webActor(session));
  return NextResponse.json({ count });
}
