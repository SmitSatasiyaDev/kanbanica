import type { SpaceAccess, SpaceLevel } from "@/lib/permissions";
import {
  canAccessSpace,
  checkSpaceAccess,
  getAccessibleSpaceIds,
  getSpacePermission,
  getWorkspaceMembership,
  hasPermissionLevel,
  requireEditAccess,
  requireViewAccess,
} from "@/lib/permissions";
import type { Actor } from "@/lib/services/actor";

// Space access for an Actor. A web or personal-token actor gets exactly what
// lib/permissions answers for its user id (one call, result unchanged). An agent
// actor gets the same answer for its owner, capped by the agent's grant for that
// project: min(owner's live level, grant). No grant means the project is
// invisible ("not found"), and no lib/permissions call is made for it.

function grantOf(actor: Actor, spaceId: string): SpaceLevel | undefined {
  const grants = actor.agent?.grants;
  return grants && Object.hasOwn(grants, spaceId) ? grants[spaceId] : undefined;
}

// True for every non-agent actor; for an agent, only for projects it holds a
// grant on. Pure: no query.
export function agentMaySee(actor: Actor, spaceId: string): boolean {
  return !actor.agent || grantOf(actor, spaceId) !== undefined;
}

// min(level, the agent's grant). Null without a grant or without a level.
// Non-agents keep `level` as is.
export function capByAgent(
  actor: Actor,
  spaceId: string,
  level: SpaceLevel | null
): SpaceLevel | null {
  if (!actor.agent) {
    return level;
  }
  const grant = grantOf(actor, spaceId);
  if (!grant || level === null) {
    return null;
  }
  return hasPermissionLevel(level, grant) ? grant : level;
}

// The actor's role in a workspace, for the few actions that need Owner/Admin
// rather than a project level. Null for an agent or a session (an agent never
// holds a workspace role), for a token restricted to another workspace, and for
// a user who is not an ACTIVE member. Web actors are never restricted.
export async function actorWorkspaceRole(
  actor: Actor,
  workspaceId: string
): Promise<"OWNER" | "ADMIN" | "MEMBER" | "GUEST" | null> {
  if (actor.agent || actor.session) {
    return null;
  }
  if (actor.workspaceId && actor.workspaceId !== workspaceId) {
    return null;
  }
  const membership = await getWorkspaceMembership(actor.userId, workspaceId);
  return membership?.role ?? null;
}

export async function actorSpacePermission(
  actor: Actor,
  workspaceId: string,
  spaceId: string
): Promise<SpaceLevel | null> {
  if (!actor.agent) {
    return getSpacePermission(actor.userId, workspaceId, spaceId);
  }
  if (!agentMaySee(actor, spaceId)) {
    return null;
  }
  return capByAgent(
    actor,
    spaceId,
    await getSpacePermission(actor.userId, workspaceId, spaceId)
  );
}

export async function actorCanAccessSpace(
  actor: Actor,
  workspaceId: string,
  spaceId: string
): Promise<boolean> {
  if (!actor.agent) {
    return canAccessSpace(actor.userId, workspaceId, spaceId);
  }
  if (!agentMaySee(actor, spaceId)) {
    return false;
  }
  return canAccessSpace(actor.userId, workspaceId, spaceId);
}

// The owner's accessible project ids that the agent also holds a grant on.
export async function actorAccessibleSpaceIds(
  actor: Actor,
  workspaceId: string,
  archivedOnly?: boolean
): Promise<string[]> {
  // The third argument is only passed when given, so web callers keep the exact
  // call they made before.
  const ownerIds =
    archivedOnly === undefined
      ? await getAccessibleSpaceIds(actor.userId, workspaceId)
      : await getAccessibleSpaceIds(actor.userId, workspaceId, archivedOnly);
  if (!actor.agent) {
    return ownerIds;
  }
  return ownerIds.filter((id) => agentMaySee(actor, id));
}

export async function actorCheckSpaceAccess(
  actor: Actor,
  workspaceId: string,
  spaceId: string,
  minLevel: SpaceLevel
): Promise<SpaceAccess> {
  if (!actor.agent) {
    return checkSpaceAccess(actor.userId, workspaceId, spaceId, minLevel);
  }
  const grant = grantOf(actor, spaceId);
  if (!grant) {
    return "not_found";
  }
  const result = await checkSpaceAccess(
    actor.userId,
    workspaceId,
    spaceId,
    minLevel
  );
  if (result === "ok" && !hasPermissionLevel(grant, minLevel)) {
    return "forbidden";
  }
  return result;
}

export async function actorRequireViewAccess(
  actor: Actor,
  workspaceId: string,
  spaceId: string
): Promise<{ error: string } | null> {
  if (!actor.agent) {
    return requireViewAccess(actor.userId, workspaceId, spaceId);
  }
  if (!agentMaySee(actor, spaceId)) {
    return { error: "Forbidden" };
  }
  return requireViewAccess(actor.userId, workspaceId, spaceId);
}

export async function actorRequireEditAccess(
  actor: Actor,
  workspaceId: string,
  spaceId: string
): Promise<{ error: string } | null> {
  if (!actor.agent) {
    return requireEditAccess(actor.userId, workspaceId, spaceId);
  }
  const grant = grantOf(actor, spaceId);
  if (!grant || !hasPermissionLevel(grant, "edit")) {
    return { error: "Forbidden" };
  }
  return requireEditAccess(actor.userId, workspaceId, spaceId);
}
