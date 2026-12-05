"use client";

import { RobotIcon } from "@phosphor-icons/react";
import * as React from "react";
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
// `stack` is the avatar's z-index: in an overlapping row earlier avatars sit on
// top, so the next avatar never paints over their corner marks.
export function AgentAvatar({
  name,
  initials,
  ended = false,
  live = false,
  size = "sm",
  stack,
}: {
  name: string;
  initials?: string;
  ended?: boolean;
  live?: boolean;
  size?: keyof typeof SIZES;
  stack?: number;
}) {
  const s = SIZES[size];
  return (
    <span
      className="relative flex shrink-0"
      style={stack === undefined ? undefined : { zIndex: stack }}
    >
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

const FOCUS_RING =
  "outline-none transition-[box-shadow] focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100";

// Pressing a chip only opens its tooltip. The row, card or cell around it
// opens something on click or Enter/Space, so neither may reach it.
function swallowClick(e: React.MouseEvent) {
  e.stopPropagation();
}
function swallowKey(e: React.KeyboardEvent) {
  if (e.key === "Enter" || e.key === " ") {
    e.stopPropagation();
  }
}

// Agents on a task, shown after the people avatars. Active agents come first;
// ended ones are dimmed. The names live in a tooltip that opens on hover and on
// keyboard focus, and in text a screen reader reads with the button.
// `hiddenPeople` are people the cell had no room for: one "+N" bubble, with its
// own tooltip, covers them and the agents that were left out.
export function AgentAssigneeChips({
  agents,
  max = 2,
  hiddenPeople = [],
  size = "sm",
  className,
}: {
  agents: AgentChipData[];
  max?: number;
  hiddenPeople?: string[];
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const nowMs = useMinuteTick();
  const descId = React.useId();
  if (agents.length === 0) {
    return null;
  }

  const ordered = [
    ...agents.filter((a) => !a.ended),
    ...agents.filter((a) => a.ended),
  ];
  const initials = agentInitials(ordered.map((a) => a.name));
  const shown = ordered.slice(0, max);
  const hiddenAgents = ordered.slice(max);
  const hidden = hiddenAgents.length + hiddenPeople.length;
  const s = SIZES[size];
  const stateOf = (a: AgentChipData): "working" | "ended" | null => {
    if (a.ended) {
      return "ended";
    }
    return isAgentLive(a, nowMs) ? "working" : null;
  };
  const describe = (a: AgentChipData) => {
    const state = stateOf(a);
    return state ? `${a.name}, ${state}` : a.name;
  };

  return (
    <span className={cn("flex shrink-0 items-center -space-x-1.5", className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-describedby={descId}
            aria-label="Agents on this task"
            className={cn(
              "relative z-10 flex cursor-default items-center -space-x-1.5 rounded-full",
              FOCUS_RING
            )}
            onClick={swallowClick}
            onKeyDown={swallowKey}
            type="button"
          >
            {/* First, not last: `-space-x-*` puts a negative end margin on every
                child but the last, and that must be an avatar, or the button
                clips its avatar, the focus ring and the "+N" next to it. */}
            <span className="sr-only" id={descId}>
              {ordered.map(describe).join("; ")}
            </span>
            {shown.map((a, i) => (
              <AgentAvatar
                ended={a.ended}
                initials={initials[i]}
                key={a.agentId}
                live={stateOf(a) === "working"}
                name={a.name}
                size={size}
                stack={shown.length - i}
              />
            ))}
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
      {hidden > 0 ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label={`${hidden} more: ${[
                ...hiddenPeople,
                ...hiddenAgents.map(describe),
              ].join("; ")}`}
              className={cn(
                s.more,
                "flex cursor-default items-center justify-center rounded-full border-2 border-base-100 bg-base-200 ml-1.5 font-medium text-base-content/60",
                FOCUS_RING
              )}
              onClick={swallowClick}
              onKeyDown={swallowKey}
              type="button"
            >
              +{hidden}
            </button>
          </TooltipTrigger>
          <TooltipContent className="px-2 py-1 text-2xs" side="top">
            <div className="space-y-0.5">
              {hiddenPeople.map((name) => (
                <p className="max-w-56 truncate" key={`p-${name}`}>
                  {name}
                </p>
              ))}
              {hiddenAgents.map((a) => {
                const state = stateOf(a);
                return (
                  <p className="max-w-56 truncate" key={a.agentId}>
                    {a.name}
                    <span className="ml-1.5 opacity-70">
                      {state ? `agent, ${state}` : "agent"}
                    </span>
                  </p>
                );
              })}
            </div>
          </TooltipContent>
        </Tooltip>
      ) : null}
    </span>
  );
}
