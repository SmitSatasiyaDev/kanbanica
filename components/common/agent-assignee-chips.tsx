"use client";

import { RobotIcon } from "@phosphor-icons/react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AgentChipData } from "@/lib/agent-chips";
import { userInitials } from "@/lib/priority-config";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: {
    avatar: "size-6",
    text: "text-[9px]",
    more: "size-6 text-2xs",
  },
  md: {
    avatar: "size-7",
    text: "text-2xs",
    more: "size-7 text-xs",
  },
} as const;

function stateOf(agent: AgentChipData): "working" | "ended" | null {
  if (agent.ended) {
    return "ended";
  }
  return agent.working?.live ? "working" : null;
}

// An agent's initials with a robot mark in the corner, so it never reads as a
// person. `live` adds the green dot for work in progress.
export function AgentAvatar({
  name,
  ended = false,
  live = false,
  size = "sm",
}: {
  name: string;
  ended?: boolean;
  live?: boolean;
  size?: keyof typeof SIZES;
}) {
  const s = SIZES[size];
  return (
    <span className="relative flex shrink-0">
      <Avatar
        className={cn(
          s.avatar,
          "border-2 border-base-100",
          ended && "opacity-50"
        )}
      >
        <AvatarFallback
          className={cn(s.text, "bg-base-300 font-semibold text-base-content")}
        >
          {userInitials(name)}
        </AvatarFallback>
      </Avatar>
      <span
        aria-hidden="true"
        className={cn(
          "absolute -right-0.5 -bottom-0.5 flex size-3 items-center justify-center rounded-full bg-base-100 text-base-content/70 ring-1 ring-base-300",
          ended && "opacity-50"
        )}
      >
        <RobotIcon className="size-2" weight="fill" />
      </span>
      {live ? (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-success ring-2 ring-base-100"
        />
      ) : null}
    </span>
  );
}

// Agents on a task, shown after the people avatars. Active agents come first;
// ended ones are dimmed. A green dot marks live work, a robot mark tells an
// agent from a person. The names live in a tooltip and in an accessible label.
export function AgentAssigneeChips({
  agents,
  max = 2,
  size = "sm",
  className,
}: {
  agents: AgentChipData[];
  max?: number;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  if (agents.length === 0) {
    return null;
  }

  const ordered = [
    ...agents.filter((a) => !a.ended),
    ...agents.filter((a) => a.ended),
  ];
  const shown = ordered.slice(0, max);
  const hidden = ordered.length - shown.length;
  const s = SIZES[size];

  const label = `Agents: ${ordered
    .map((a) => {
      const state = stateOf(a);
      return state ? `${a.name} (${state})` : a.name;
    })
    .join(", ")}`;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          aria-label={label}
          className={cn("flex shrink-0 items-center gap-1", className)}
          role="img"
        >
          {shown.map((a) => (
            <AgentAvatar
              ended={a.ended}
              key={a.agentId}
              live={stateOf(a) === "working"}
              name={a.name}
              size={size}
            />
          ))}
          {hidden > 0 ? (
            <span
              aria-hidden="true"
              className={cn(
                s.more,
                "flex items-center justify-center rounded-full border-2 border-base-100 bg-base-200 font-medium text-base-content/60"
              )}
            >
              +{hidden}
            </span>
          ) : null}
        </span>
      </TooltipTrigger>
      <TooltipContent className="px-2 py-1 text-2xs" side="top">
        <div className="space-y-0.5">
          {ordered.map((a) => {
            const state = stateOf(a);
            return (
              <p className="max-w-56 truncate" key={a.agentId}>
                {a.name}
                {state ? (
                  <span className="ml-1.5 opacity-70">{state}</span>
                ) : null}
              </p>
            );
          })}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
