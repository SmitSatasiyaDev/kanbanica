"use client";

import { XIcon } from "@phosphor-icons/react";
import * as React from "react";
import { toast } from "sonner";
import { removeAgentAssigneeAction } from "@/app/actions/agent-assignee";
import {
  formatAgentTime,
  formatWorkingFor,
} from "@/components/agents/format-agent-time";
import { AgentAvatar } from "@/components/common/agent-assignee-chips";
import { AgentBadge } from "@/components/common/agent-badge";
import { useTimezone } from "@/components/common/timezone-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useMinuteTick } from "@/hooks/use-minute-tick";
import { agentInitials, isAgentLive } from "@/lib/agent-chips";
import { agentByline, DELETED_USER_LABEL } from "@/lib/author";
import { cn } from "@/lib/utils";

// What the task detail carries per agent (`agentAssignees` from loadTaskDetail).
// Dates arrive as Date from a server action; a string is accepted too.
export type TaskAgentRow = {
  agentId: string;
  ended: boolean;
  label: string | null;
  name: string;
  ownerName: string | null;
  via: string | null;
  // `live` is not read: whether a claim still counts as live depends on the
  // clock, so it is worked out here from `lastSeenAt`.
  working: {
    lastSeenAt: Date | string | null;
    note: string | null;
    since: Date | string;
  } | null;
};

// The Agents block of a task: who is on it, what each is doing, and a way for
// a person with Edit to take an agent off. Live work comes only from the claim
// the server sends, never from the activity feed.
export function TaskAgentsBlock({
  agents,
  canEdit,
  taskId,
  onChanged,
}: {
  agents: TaskAgentRow[];
  canEdit: boolean;
  taskId: string;
  onChanged: () => void;
}) {
  // One shared minute tick: the duration counts up, and a claim that lapses
  // while the panel stays open stops showing as "Working now".
  const nowMs = useMinuteTick();
  const [removing, setRemoving] = React.useState<string | null>(null);
  const initials = agentInitials(agents.map((a) => a.name));

  const remove = React.useCallback(
    async (agentId: string) => {
      setRemoving(agentId);
      const res = await removeAgentAssigneeAction(taskId, agentId);
      setRemoving(null);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      onChanged();
    },
    [taskId, onChanged]
  );

  return (
    <ul className="space-y-3">
      {agents.map((agent, i) => (
        <AgentItem
          agent={agent}
          canEdit={canEdit}
          initials={initials[i]}
          key={agent.agentId}
          nowMs={nowMs}
          onRemove={remove}
          removing={removing === agent.agentId}
        />
      ))}
    </ul>
  );
}

function AgentItem({
  agent,
  canEdit,
  initials,
  nowMs,
  removing,
  onRemove,
}: {
  agent: TaskAgentRow;
  canEdit: boolean;
  initials: string;
  nowMs: number;
  removing: boolean;
  onRemove: (agentId: string) => void;
}) {
  const timeZone = useTimezone();
  const handleRemove = React.useCallback(
    () => onRemove(agent.agentId),
    [onRemove, agent.agentId]
  );
  const byline = agentByline({
    via: agent.via,
    onBehalfOf: agent.ownerName ?? DELETED_USER_LABEL,
  });
  const now = new Date(nowMs);
  const live = isAgentLive(agent, nowMs) ? agent.working : null;
  const sinceIso = live ? new Date(live.since).toISOString() : null;

  return (
    <li className="flex items-start gap-2">
      <AgentAvatar
        ended={agent.ended}
        initials={initials}
        live={Boolean(live)}
        name={agent.name}
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span
            className={cn(
              "min-w-0 max-w-full break-words font-medium text-sm",
              agent.ended && "text-base-content/60"
            )}
          >
            {agent.name}
          </span>
          <AgentBadge />
          {agent.ended ? (
            <Badge
              className="rounded-md border border-base-300 px-1.5 py-0.5 font-medium text-base-content/60 text-xs leading-none"
              variant="outline"
            >
              Ended
            </Badge>
          ) : null}
        </div>
        {byline ? (
          <p className="mt-0.5 break-words text-base-content/60 text-xs">
            {byline}
          </p>
        ) : null}
        {agent.label ? (
          <p
            className="mt-0.5 line-clamp-2 break-words text-base-content/60 text-xs italic"
            title={agent.label}
          >
            {agent.label}
          </p>
        ) : null}
        {live && sinceIso ? (
          <>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs">
              <span
                className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium"
                title={`Since ${formatAgentTime(sinceIso, now, timeZone).title}`}
              >
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full bg-success"
                />
                Working now
              </span>
              <span className="whitespace-nowrap text-base-content/60">
                for {formatWorkingFor(sinceIso, now)}
              </span>
            </p>
            {live.note ? (
              <p
                className="mt-0.5 line-clamp-2 break-words text-base-content/60 text-xs"
                title={live.note}
              >
                {live.note}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
      {canEdit ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={`Remove ${agent.name} from this task`}
              className="-mt-0.5 -mr-1 size-6 shrink-0 text-base-content/60 hover:text-base-content focus-visible:border-base-content focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
              disabled={removing}
              onClick={handleRemove}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <XIcon className="size-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent className="px-2 py-1 text-2xs" side="top">
            Remove from task
          </TooltipContent>
        </Tooltip>
      ) : null}
    </li>
  );
}
