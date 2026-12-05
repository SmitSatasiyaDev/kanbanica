import type { SpaceLevel } from "@/lib/permissions";
import { getWorkspaceMembership } from "@/lib/permissions";
import type { Actor } from "@/lib/services/actor";
import { actorCheckSpaceAccess } from "@/lib/services/actor-access";
import type { Denied, SpaceRef } from "@/lib/services/resource-context";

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

// Checks the token's workspace rules first, then the space permission (for an
// agent: the owner's permission capped by the agent's grant). A gate failure
// answers "not_found" even when the permission check would say "forbidden", so
// a token cannot probe for resources it may not use. `ctx` is a resolved
// location (resolveSpaceContext / resolveListContext / resolveStatusContext);
// null means the resource is missing.
export async function authorizeWithGate<T extends SpaceRef>(
  actor: Actor,
  ctx: T | null,
  minLevel: SpaceLevel
): Promise<{ ctx: T } | Denied> {
  if (!ctx || !(await actorCanUseWorkspace(actor, ctx.workspaceId))) {
    return { denied: "not_found" };
  }
  const result = await actorCheckSpaceAccess(
    actor,
    ctx.workspaceId,
    ctx.spaceId,
    minLevel
  );
  return result === "ok" ? { ctx } : { denied: result };
}
