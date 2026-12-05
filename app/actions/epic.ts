"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import type { EpicRef } from "@/lib/epics";
import { webActor } from "@/lib/services/actor";
import { searchEpics } from "@/lib/services/epic-service";

const MAX_SEARCH_QUERY_CHARS = 200;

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
  // A server action takes up to about 1 MB; the query goes into an ILIKE, so it
  // is cut to a sane length (by character, not by code unit).
  const text =
    typeof query === "string"
      ? [...query].slice(0, MAX_SEARCH_QUERY_CHARS).join("")
      : "";
  const epics = await searchEpics(webActor(session), workspaceId, text);
  return { epics };
}
