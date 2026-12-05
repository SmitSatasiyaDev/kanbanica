"use client";

import Link from "next/link";
import * as React from "react";
import { AgentBadge } from "@/components/common/agent-badge";
import { useTimezone } from "@/components/common/timezone-provider";
import { Badge } from "@/components/ui/badge";
import type {
  OverviewAgentRef,
  OverviewDone,
  OverviewTask,
  OverviewWorking,
} from "@/lib/services/agents-overview";
import { cn } from "@/lib/utils";
import type { AgentTaskRowData } from "./agents-model";
import { formatAgentTime, formatWorkingFor } from "./format-agent-time";

// Agents beyond this many on one task sit behind a "Show more" button.
const AGENTS_SHOWN = 3;

interface AgentTaskRowProps {
  data: AgentTaskRowData;
  now: Date;
  workspaceId: string;
}

export function AgentTaskRow({ data, now, workspaceId }: AgentTaskRowProps) {
  const task: OverviewTask = data.row;
  const timeZone = useTimezone();
  const [expanded, setExpanded] = React.useState(false);
  const showAll = React.useCallback(() => setExpanded(true), []);

  const agents: OverviewAgentRef[] =
    data.kind === "assigned" ? data.row.agents : [data.row];
  const hidden = expanded ? 0 : Math.max(0, agents.length - AGENTS_SHOWN);
  const visibleAgents = hidden > 0 ? agents.slice(0, AGENTS_SHOWN) : agents;

  return (
    <li className="grid gap-x-6 gap-y-2.5 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]">
      <div className="min-w-0">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 text-xs text-base-content/60 tabular-nums">
            #{task.seqNumber}
          </span>
          <Link
            className="line-clamp-2 min-w-0 break-words rounded-sm font-medium text-sm outline-none transition-[box-shadow] hover:underline focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
            href={`/${workspaceId}/task/${task.taskId}`}
            title={task.title}
          >
            {task.title}
          </Link>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-base-content/60 text-xs">
          <span className="min-w-0 max-w-full truncate">{task.spaceName}</span>
          {task.status ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium text-xs"
              style={{
                backgroundColor: `${task.status.color}18`,
                color: task.status.color,
              }}
            >
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: task.status.color }}
              />
              {task.status.name}
            </span>
          ) : null}
          {data.kind === "assigned" && data.row.workingNow ? (
            <Badge
              className="rounded-md bg-success px-1.5 py-0.5 font-medium text-success-content text-xs leading-none"
              variant="default"
            >
              Working now
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="min-w-0 space-y-2">
        {visibleAgents.map((agent) => (
          <AgentLine agent={agent} key={agent.agentId}>
            {data.kind === "working" && (
              <WorkingMeta now={now} row={data.row} timeZone={timeZone} />
            )}
            {data.kind === "done" && (
              <DoneMeta now={now} row={data.row} timeZone={timeZone} />
            )}
          </AgentLine>
        ))}
        {hidden > 0 && (
          <button
            className="rounded-sm text-base-content/60 text-xs outline-none transition-[box-shadow] hover:text-base-content hover:underline focus-visible:text-base-content focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
            onClick={showAll}
            type="button"
          >
            Show {hidden} more
          </button>
        )}
      </div>
    </li>
  );
}

function AgentLine({
  agent,
  children,
}: {
  agent: OverviewAgentRef;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("min-w-0", agent.ended && "text-base-content/60")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className="min-w-0 max-w-full truncate font-medium text-sm"
          title={agent.name}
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
        {agent.via ? (
          <span className="min-w-0 truncate text-base-content/60 text-xs">
            via {agent.via}
          </span>
        ) : null}
      </div>
      {agent.label ? (
        <p
          className="mt-0.5 truncate text-base-content/60 text-xs italic"
          title={agent.label}
        >
          {agent.label}
        </p>
      ) : null}
      {children}
    </div>
  );
}

function WorkingMeta({
  row,
  now,
  timeZone,
}: {
  row: OverviewWorking;
  now: Date;
  timeZone: string;
}) {
  const since = formatAgentTime(row.since, now, timeZone);
  const workingFor = formatWorkingFor(row.since, now);
  return (
    <>
      <p className="mt-1 flex items-center gap-1.5 text-xs">
        <span aria-hidden="true" className="size-2 rounded-full bg-success" />
        <span title={`Since ${since.title}`}>working for {workingFor}</span>
      </p>
      {row.note ? (
        <p
          className="mt-0.5 truncate text-base-content/60 text-xs"
          title={row.note}
        >
          {row.note}
        </p>
      ) : null}
    </>
  );
}

function DoneMeta({
  row,
  now,
  timeZone,
}: {
  row: OverviewDone;
  now: Date;
  timeZone: string;
}) {
  const done = formatAgentTime(row.doneAt, now, timeZone);
  return (
    <p className="mt-1 text-base-content/60 text-xs" title={done.title}>
      done {done.text}
    </p>
  );
}
