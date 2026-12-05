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
  if (author.type === "agent") {
    return { name: author.name, image: author.image };
  }
  return { name: n.actorName, image: n.actorImage };
}

// The stored title of an agent's notification starts "<name> (agent)", which
// push and email need because they have no badge. Where the row shows the
// Agent badge, "(agent)" would say it twice, so only that exact prefix is cut.
// The title in the database is untouched.
export function notificationTitle(
  n: NotificationActorFields,
  title: string
): string {
  const author = notificationAuthor(n);
  if (author.type !== "agent") {
    return title;
  }
  const prefix = `${author.name} (agent)`;
  return title.startsWith(prefix)
    ? `${author.name}${title.slice(prefix.length)}`
    : title;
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
