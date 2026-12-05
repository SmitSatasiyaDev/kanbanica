import { AgentBadge } from "@/components/common/agent-badge";
import type { AuthorDisplay } from "@/lib/author";
import { agentByline, authorDisplay, withVia } from "@/lib/author";
import { cn } from "@/lib/utils";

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
  // The row's author column. A system id (GitHub) has no user row, so without
  // it the row reads as a deleted user.
  actorUserId?: string | null;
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
    userId: a.actorUserId ?? null,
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
  if (display.type === "system") {
    return { name: display.name, email: null, image: null };
  }
  if (display.type === "agent") {
    return { name: display.name, email: null, image: display.image };
  }
  return { name: a.actorName, email: a.actorEmail, image: a.actorImage };
}

// The author's name. For an agent it is followed by the Agent badge and the
// byline. `className` styles the name only, so each call site keeps its own
// font classes. `wrapperClassName` sizes the whole agent group (name, badge
// and byline); a call site that needs it to fill a flex row passes
// `min-w-0 flex-1` here, never on `className`, which only reaches the name.
export function AuthorName({
  display,
  className,
  wrapperClassName,
}: {
  display: AuthorDisplay;
  className?: string;
  wrapperClassName?: string;
}) {
  if (display.type !== "agent") {
    return (
      <span className={cn(className, wrapperClassName)}>{display.name}</span>
    );
  }
  const byline = agentByline(display);
  return (
    <span
      className={cn(
        "inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5",
        wrapperClassName
      )}
    >
      <span className={className}>{display.name}</span>
      <AgentBadge />
      {byline ? (
        <span className="whitespace-nowrap font-normal text-base-content/60 text-xs">
          {byline}
        </span>
      ) : null}
    </span>
  );
}
