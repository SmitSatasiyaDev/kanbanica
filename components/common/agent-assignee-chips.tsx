"use client";

import { RobotIcon } from "@phosphor-icons/react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useMinuteTick } from "@/hooks/use-minute-tick";
import type { AgentChipData } from "@/lib/agent-chips";
import { agentInitials, isAgentLive } from "@/lib/agent-chips";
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

// An agent's initials with a robot mark in the corner, so it never reads as a
// person. Live work is shown three ways: a green ring around the avatar, a
// green dot, and (in the tooltip and the detail block) the word "working".
export function AgentAvatar({
  name,
  initials,
  ended = false,
  live = false,
  size = "sm",
}: {
  name: string;
  initials?: string;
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
          live ? "ring-2 ring-success" : "border-2 border-base-100",
          ended && "opacity-50"
        )}
      >
        <AvatarFallback
          className={cn(s.text, "bg-base-300 font-semibold text-base-content")}
        >
          {initials ?? name.slice(0, 2).toUpperCase()}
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
// ended ones are dimmed. The names live in a tooltip that opens on hover and on
// keyboard focus, and in an accessible label. `moreCount` adds people the cell
// had no room for, so one "+N" covers everything left out.
export function AgentAssigneeChips({
  agents,
  max = 2,
  moreCount = 0,
  size = "sm",
  className,
}: {
  agents: AgentChipData[];
  max?: number;
  moreCount?: number;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const nowMs = useMinuteTick();
  if (agents.length === 0) {
    return null;
  }

  const ordered = [
    ...agents.filter((a) => !a.ended),
    ...agents.filter((a) => a.ended),
  ];
  const initials = agentInitials(ordered.map((a) => a.name));
  const shown = ordered.slice(0, max);
  const hidden = ordered.length - shown.length + moreCount;
  const s = SIZES[size];
  const stateOf = (a: AgentChipData): "working" | "ended" | null => {
    if (a.ended) {
      return "ended";
    }
    return isAgentLive(a, nowMs) ? "working" : null;
  };

  const label = `Agents: ${ordered
    .map((a) => {
      const state = stateOf(a);
      return state ? `${a.name} (${state})` : a.name;
    })
    .join(", ")}`;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={label}
          className={cn(
            "flex shrink-0 cursor-default items-center -space-x-1.5 rounded-full outline-none transition-[box-shadow] focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100",
            className
          )}
          type="button"
        >
          {shown.map((a, i) => (
            <AgentAvatar
              ended={a.ended}
              initials={initials[i]}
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
        </button>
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
