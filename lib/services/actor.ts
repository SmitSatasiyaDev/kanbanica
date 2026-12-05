import type { SpaceLevel } from "@/lib/permissions";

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

// Who is performing an action. Web actions build one from the session; the MCP
// endpoint builds one from a personal API token (see lib/api-token.ts).
export type Actor = {
  userId: string;
  name: string | null;
  email: string;
  source: "web" | "mcp";
  tokenId?: string;
  // Web actors are always "write".
  scope: "read" | "write";
  // Token restriction to one workspace; null for web actors and for tokens that
  // cover all of the user's workspaces.
  workspaceId: string | null;
  agent?: ActorAgent;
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

// The agent's id for agent actors; undefined for web and personal-token actors.
export function actorAgentId(actor: Actor): string | undefined {
  return actor.agent?.id;
}

// Name used in notification titles. Agents read "<name> (agent)".
export function actorDisplayName(actor: Actor): string {
  if (actor.agent) {
    return `${actor.agent.name} (agent)`;
  }
  return actor.name ?? actor.email ?? "Someone";
}

// Adds `source` to activity-log meta for non-web actors only. Web rows keep the
// exact meta they had before this field existed. Agent actors also carry
// `agentId`, which writeActivityLog lifts into the activity_log.agent_id column.
export function withActorSource(
  actor: Actor,
  meta: Record<string, unknown>
): Record<string, unknown> {
  if (actor.source === "web") {
    return meta;
  }
  if (actor.agent) {
    return { ...meta, source: actor.source, agentId: actor.agent.id };
  }
  return { ...meta, source: actor.source };
}
