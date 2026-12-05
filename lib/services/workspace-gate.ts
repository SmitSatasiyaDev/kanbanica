import { getWorkspaceMembership } from "@/lib/permissions";
import type { Actor } from "@/lib/services/actor";

// Whether the actor may use this workspace at all. Web actors fall back to the
// existing space-based checks; MCP actors need an ACTIVE non-guest membership
// and must be inside their token's workspace restriction.
export async function actorCanUseWorkspace(
  actor: Actor,
  workspaceId: string
): Promise<boolean> {
  if (actor.workspaceId && actor.workspaceId !== workspaceId) {
    return false;
  }
  if (actor.source === "mcp") {
    const membership = await getWorkspaceMembership(actor.userId, workspaceId);
    return !!membership && membership.role !== "GUEST";
  }
  return true;
}
