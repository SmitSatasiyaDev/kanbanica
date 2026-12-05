// Pure, client-safe helpers for showing who wrote something. No db imports.
//
// Author type is derived, never stored: a row written by an agent has a
// non-null agent id. The existing author column (comment.author_id,
// activity_log.user_id, ...) keeps the agent's owner, so a row's "user" is the
// owner and the agent fields say which agent acted for them.

export type AuthorType = "human" | "agent" | "system";

// Things that write to a card without being a person or an agent, such as the
// GitHub webhook. A system id is stored in the same plain-text author columns as
// a user id (activity_log.user_id, notification.actor_id), so no join ever
// finds a `user` row for it: readers pass the id to `authorDisplay`, which
// names it here instead of falling back to "Deleted User".
export const SYSTEM_ACTORS: Readonly<Record<string, { name: string }>> = {
  "system:github": { name: "GitHub" },
};

export function isSystemActorId(id: string | null | undefined): boolean {
  return typeof id === "string" && Object.hasOwn(SYSTEM_ACTORS, id);
}

// The display name of a system actor id, or null for any other id.
export function systemActorName(id: string | null | undefined): string | null {
  return typeof id === "string" && isSystemActorId(id)
    ? SYSTEM_ACTORS[id].name
    : null;
}

export const DELETED_AGENT_LABEL = "Deleted agent";
export const DELETED_USER_LABEL = "Deleted User";

export type AgentFields = {
  agentId: string | null;
  agentName: string | null;
  agentImage: string | null;
};

// Call on a row after a LEFT JOIN to `agent`. An agent id whose row is gone
// (agent deleted) gets the "Deleted agent" name and no image; no agent id
// clears everything.
export function normalizeAgentFields(row: AgentFields): AgentFields {
  if (!row.agentId) {
    return { agentId: null, agentName: null, agentImage: null };
  }
  if (row.agentName === null) {
    return {
      agentId: row.agentId,
      agentName: DELETED_AGENT_LABEL,
      agentImage: null,
    };
  }
  return row;
}

// `userId` is the row's author column. A system id wins: system writers never
// carry an agent id.
export function authorTypeOf(
  agentId: string | null | undefined,
  userId?: string | null
): AuthorType {
  if (isSystemActorId(userId)) {
    return "system";
  }
  return agentId ? "agent" : "human";
}

export type AuthorDisplay = {
  type: AuthorType;
  name: string;
  image: string | null;
  // Owner's name for agent authors ("for <owner>"); null for humans.
  onBehalfOf: string | null;
  // The named agent a session ran under ("via <agent>"). Null for humans and
  // for agents without a parent.
  via: string | null;
};

export function authorDisplay(
  f: AgentFields & {
    userName: string | null;
    userEmail?: string | null;
    userImage: string | null;
    // The row's author column. Pass it from every reader of activity or
    // notification rows: a system id (GitHub) has no user row, so without it the
    // row would read "Deleted User".
    userId?: string | null;
    // A session's named agent. A parent id whose row is gone reads "Deleted agent".
    agentParentId?: string | null;
    agentParentName?: string | null;
  }
): AuthorDisplay {
  if (isSystemActorId(f.userId)) {
    return {
      type: "system",
      name: systemActorName(f.userId) ?? DELETED_USER_LABEL,
      image: null,
      onBehalfOf: null,
      via: null,
    };
  }
  if (!f.agentId) {
    return {
      type: "human",
      name: f.userName ?? f.userEmail ?? DELETED_USER_LABEL,
      image: f.userImage,
      onBehalfOf: null,
      via: null,
    };
  }
  return {
    type: "agent",
    name: f.agentName ?? DELETED_AGENT_LABEL,
    image: f.agentName ? f.agentImage : null,
    onBehalfOf: f.userName ?? f.userEmail ?? DELETED_USER_LABEL,
    via: f.agentParentId ? (f.agentParentName ?? DELETED_AGENT_LABEL) : null,
  };
}

// The muted line after an agent's name: "via <agent> · for <owner>" for a
// session under a named agent, "for <owner>" otherwise, null for neither.
export function agentByline(
  display: Pick<AuthorDisplay, "via" | "onBehalfOf">
): string | null {
  const parts: string[] = [];
  if (display.via) {
    parts.push(`via ${display.via}`);
  }
  if (display.onBehalfOf) {
    parts.push(`for ${display.onBehalfOf}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

// A reader already resolved a session's parent name (or "Deleted agent") into
// a `via` string. Apply it to an agent author; a person never has one.
export function withVia(
  display: AuthorDisplay,
  via: string | null | undefined
): AuthorDisplay {
  return display.type === "agent" && via ? { ...display, via } : display;
}

/**
 * The reporter shown on a task. `reporterAgent` is the agent that created it
 * (with `via`, the named agent a session ran under, and the owner's name);
 * `memberName` is the reporter's name from the members list, the fallback for
 * the owner's name. A human reporter who left the workspace stays "Unknown".
 */
export function reporterDisplay(
  reporterAgent:
    | {
        id: string;
        name: string;
        image: string | null;
        via: string | null;
        ownerName: string | null;
      }
    | null
    | undefined,
  memberName: string | null
): AuthorDisplay {
  const ownerName = reporterAgent?.ownerName ?? memberName ?? null;
  return withVia(
    authorDisplay({
      agentId: reporterAgent?.id ?? null,
      agentName: reporterAgent?.name ?? null,
      agentImage: reporterAgent?.image ?? null,
      userName: ownerName ?? (reporterAgent ? null : "Unknown"),
      userImage: null,
    }),
    reporterAgent?.via
  );
}

// How a comment relates to whoever is looking at it. At most one is true.
//  - isMe: the viewer's own identity wrote it.
//  - isOwner: the viewer is an agent and its owner wrote it as a person.
//  - sameOwner: another agent identity of the viewer's owner wrote it (for a
//    viewer without an agent identity, any of their own agents' comments).
// A viewer with an agent identity (an MCP session or named agent) is a new
// identity after `start_session` or a reconnect: its earlier comments read
// `sameOwner`.
export type CommentMarkers = {
  isMe: boolean;
  isOwner: boolean;
  sameOwner: boolean;
};

export function commentMarkers(
  comment: { authorId: string; agentId: string | null },
  viewer: { userId: string; agentId: string | null }
): CommentMarkers {
  const ownerWrote = comment.authorId === viewer.userId;
  if (viewer.agentId) {
    const isMe = comment.agentId === viewer.agentId;
    return {
      isMe,
      isOwner: comment.agentId === null && ownerWrote,
      sameOwner: comment.agentId !== null && ownerWrote && !isMe,
    };
  }
  return {
    isMe: comment.agentId === null && ownerWrote,
    isOwner: false,
    sameOwner: comment.agentId !== null && ownerWrote,
  };
}

// People and Agents never include system rows; those show only under "all".
export type AuthorFilter = "all" | Exclude<AuthorType, "system">;

export function matchesAuthorFilter(
  agentId: string | null | undefined,
  filter: AuthorFilter,
  userId?: string | null
): boolean {
  return filter === "all" || authorTypeOf(agentId, userId) === filter;
}
