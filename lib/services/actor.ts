import type { SpaceLevel } from "@/lib/permissions";
import type { TokenScope } from "@/lib/token-scopes";

// An agent acting through its own API token. `userId` on the Actor stays the
// agent's owner; the agent's reach is the owner's live access capped by
// `grants` (spaceId -> level). Absent for web and personal-token actors.
export type ActorAgent = {
  id: string;
  name: string;
  image: string | null;
  workspaceId: string;
  grants: Readonly<Record<string, SpaceLevel>>;
};

// The disposable identity of one MCP connection (an `agent` row with
// kind = 'session'). It carries identity only: access always comes from
// `Actor.agent` (the named agent's grants) and `Actor.userId`.
export type ActorSession = {
  id: string;
  name: string;
  label: string | null;
  parentAgentId: string | null;
  // True once the session has run a non-read-only tool.
  hasWritten: boolean;
};

// Who is performing an action. Web actions build one from the session; the MCP
// endpoint builds one from a personal API token (see lib/api-token.ts).
export type Actor = {
  userId: string;
  name: string | null;
  email: string;
  source: "web" | "mcp";
  tokenId?: string;
  // The token's own name, the base of a default session name.
  tokenName?: string;
  // Web actors are always "write".
  scope: TokenScope;
  // Token restriction to one workspace; null for web actors and for tokens that
  // cover all of the user's workspaces.
  workspaceId: string | null;
  agent?: ActorAgent;
  session?: ActorSession;
};

// Fixed message returned when a read-only token tries to change something.
export const READ_ONLY_ERROR = "This token is read-only.";

// Builds the actor for a signed-in web session. Web actors are never
// restricted to a workspace and may always write.
export function webActor(session: {
  user: { id: string; name?: string | null; email?: string | null };
}): Actor {
  return {
    userId: session.user.id,
    name: session.user.name ?? null,
    email: session.user.email ?? "",
    source: "web",
    scope: "write",
    workspaceId: null,
  };
}

// The identity to stamp on what the actor writes: the connection's session when
// there is one, else the named agent. Undefined for web actors and for
// personal-token actors without a session.
export function actorAgentId(actor: Actor): string | undefined {
  return actor.session?.id ?? actor.agent?.id;
}

// Name used in notification titles. A named agent reads "<name> (agent)". A
// session reads "<session name> (agent for <owner>)": anyone with a write token
// picks the session name, and the title is all that email, push and the digest
// show, so it must say whose agent this is.
export function actorDisplayName(actor: Actor): string {
  if (actor.session) {
    const owner = actor.name?.trim() || actor.email || "someone";
    return `${actor.session.name} (agent for ${owner})`;
  }
  if (actor.agent) {
    return `${actor.agent.name} (agent)`;
  }
  return actor.name ?? actor.email ?? "Someone";
}

// Adds `source` to activity-log meta for non-web actors only. Web rows keep the
// exact meta they had before this field existed. Agent actors also carry
// `agentId` (the session's id when there is one), which writeActivityLog lifts
// into the activity_log.agent_id column.
export function withActorSource(
  actor: Actor,
  meta: Record<string, unknown>
): Record<string, unknown> {
  if (actor.source === "web") {
    return meta;
  }
  const agentId = actorAgentId(actor);
  if (agentId) {
    return { ...meta, source: actor.source, agentId };
  }
  return { ...meta, source: actor.source };
}
