// Pure, client-safe helpers for showing who wrote something. No db imports.
//
// Author type is derived, never stored: a row written by an agent has a
// non-null agent id. The existing author column (comment.author_id,
// activity_log.user_id, ...) keeps the agent's owner, so a row's "user" is the
// owner and the agent fields say which agent acted for them.

export type AuthorType = "human" | "agent";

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

export function authorTypeOf(agentId: string | null | undefined): AuthorType {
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
    // A session's named agent. A parent id whose row is gone reads "Deleted agent".
    agentParentId?: string | null;
    agentParentName?: string | null;
  }
): AuthorDisplay {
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

export type AuthorFilter = "all" | AuthorType;

export function matchesAuthorFilter(
  agentId: string | null | undefined,
  filter: AuthorFilter
): boolean {
  return filter === "all" || authorTypeOf(agentId) === filter;
}
