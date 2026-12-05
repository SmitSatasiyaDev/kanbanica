import { AgentBadge } from "@/components/common/agent-badge";
import type { AuthorDisplay } from "@/lib/author";
import { agentByline, authorDisplay, withVia } from "@/lib/author";

// The agent fields are optional: an older payload carries none, and the
// notification then reads as a human one. `actorId` / `actorName` are the
// agent's owner when an agent acted.
export type NotificationActorFields = {
  actorAgentId?: string | null;
  actorAgentImage?: string | null;
  actorAgentName?: string | null;
  actorAgentVia?: string | null;
  // The author column: `system:github` for a GitHub notification, which the
  // list API also names, but the id is what makes the type "system".
  actorId?: string | null;
  actorImage: string | null;
  actorName: string | null;
};

export function notificationAuthor(n: NotificationActorFields): AuthorDisplay {
  return withVia(
    authorDisplay({
      agentId: n.actorAgentId ?? null,
      agentName: n.actorAgentName ?? null,
      agentImage: n.actorAgentImage ?? null,
      userName: n.actorName,
      userImage: n.actorImage,
      userId: n.actorId ?? null,
    }),
    n.actorAgentVia
  );
}

// Avatar props for the row. A human actor keeps exactly what the row carried
// before (a system notification has no name and shows "?").
export function notificationAvatar(n: NotificationActorFields): {
  image: string | null;
  name: string | null;
} {
  const author = notificationAuthor(n);
  if (author.type === "agent" || author.type === "system") {
    return { name: author.name, image: author.image };
  }
  return { name: n.actorName, image: n.actorImage };
}

// The stored title of an agent's notification starts "<name> (agent)" (a named
// agent) or "<name> (agent for <owner>)" (a session), which push and email need
// because they have no badge. Where the row shows the Agent badge and the
// "for <owner>" byline, that suffix would say it twice, so only that exact
// leading prefix is cut. The title in the database is untouched.
export function notificationTitle(
  n: NotificationActorFields,
  title: string
): string {
  const author = notificationAuthor(n);
  if (author.type !== "agent") {
    return title;
  }
  const named = `${author.name} (agent)`;
  if (title.startsWith(named)) {
    return `${author.name}${title.slice(named.length)}`;
  }
  const session = `${author.name} (agent for `;
  if (title.startsWith(session)) {
    // The owner is the row's actor name when it has one (it may contain
    // parentheses).
    const owner = n.actorName;
    if (owner && title.startsWith(`${owner})`, session.length)) {
      return `${author.name}${title.slice(session.length + owner.length + 1)}`;
    }
    // The owner may have renamed themselves since the title was stored, or be
    // shown by email, and the stored name may contain ")" too. What follows the
    // suffix is always a lowercase verb ("commented on", "created", ...), so the
    // suffix ends at the first ")" that a space and a lowercase letter follow.
    const rest = title.slice(session.length);
    const end = /\)(?= [a-z])/u.exec(rest);
    if (end) {
      return `${author.name}${rest.slice(end.index + 1)}`;
    }
  }
  return title;
}

// Leading part of a notification's meta line: the badge and the owner the
// agent acted for. The title already names the agent, so the name is not
// repeated. Renders nothing for a human actor.
export function NotificationAgentNote({ author }: { author: AuthorDisplay }) {
  if (author.type !== "agent") {
    return null;
  }
  const byline = agentByline(author);
  return (
    <>
      <AgentBadge className="shrink-0" />
      {byline ? <span className="min-w-0 truncate">{byline}</span> : null}
      <span aria-hidden>·</span>
    </>
  );
}
