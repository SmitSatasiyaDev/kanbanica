"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import type { EpicRef } from "@/lib/epics";
import { webActor } from "@/lib/services/actor";
import { searchEpics } from "@/lib/services/epic-service";

// The epic picker's search. The epic service holds every rule (live epics only,
// projects the user can open); this only builds the web actor.
export async function searchEpicsAction(
  workspaceId: string,
  query: string
): Promise<{ epics: EpicRef[] } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }
  const epics = await searchEpics(
    webActor(session),
    workspaceId,
    typeof query === "string" ? query : ""
  );
  return { epics };
}
