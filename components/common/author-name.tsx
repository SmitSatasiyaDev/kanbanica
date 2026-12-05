import { AgentBadge } from "@/components/common/agent-badge";
import type { AuthorDisplay } from "@/lib/author";
import { agentByline, authorDisplay, withVia } from "@/lib/author";

// Rows from the activity read models carry the user of record as `actor*` and
// the agent as `actorAgent*`. The agent fields are optional because a cached
// payload from before agents existed has none: a missing value reads as human.
export type ActorFields = {
  actorAgentId?: string | null;
  actorAgentImage?: string | null;
  actorAgentName?: string | null;
  actorAgentVia?: string | null;
  actorEmail: string | null;
  actorImage: string | null;
  actorName: string | null;
};

export function actorAuthor(
  a: ActorFields,
  humanFallback?: string
): AuthorDisplay {
  const display = authorDisplay({
    agentId: a.actorAgentId ?? null,
    agentName: a.actorAgentName ?? null,
    agentImage: a.actorAgentImage ?? null,
    userName: a.actorName,
    userEmail: a.actorEmail,
    userImage: a.actorImage,
  });
  const author = withVia(display, a.actorAgentVia);
  if (
    humanFallback &&
    author.type === "human" &&
    !(a.actorName ?? a.actorEmail)
  ) {
    return { ...author, name: humanFallback };
  }
  return author;
}

// `UserAvatar` props for an activity row. A human row keeps exactly the props
// it had before; an agent row shows the agent's avatar and its initials, never
// the owner's email.
export function actorAvatarProps(
  a: ActorFields,
  display: AuthorDisplay
): { email: string | null; image: string | null; name: string | null } {
  if (display.type === "agent") {
    return { name: display.name, email: null, image: display.image };
  }
  return { name: a.actorName, email: a.actorEmail, image: a.actorImage };
}

// The author's name. For an agent it is followed by the Agent badge and the
// byline. `className` styles the name only, so each call site keeps its own
// font classes.
export function AuthorName({
  display,
  className,
}: {
  display: AuthorDisplay;
  className?: string;
}) {
  if (display.type !== "agent") {
    return <span className={className}>{display.name}</span>;
  }
  const byline = agentByline(display);
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span className={className}>{display.name}</span>
      <AgentBadge />
      {byline ? (
        <span className="font-normal text-base-content/60 text-xs">
          {byline}
        </span>
      ) : null}
    </span>
  );
}
