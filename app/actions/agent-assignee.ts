"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { webActor } from "@/lib/services/actor";
import { removeAgentAssignee } from "@/lib/services/agent-assignment-service";

// A person with Edit on the task's project removes an agent from the task.
// Agents assign themselves, so the web has no way to add one. The location
// comes from the task row.
export async function removeAgentAssigneeAction(
  taskId: string,
  agentId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }
  const res = await removeAgentAssignee(webActor(session), taskId, agentId);
  if ("error" in res) {
    return { error: res.error };
  }
  return { ok: true };
}
