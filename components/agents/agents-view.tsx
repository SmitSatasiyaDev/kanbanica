"use client";

import { RobotIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import * as React from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  AgentsOverview,
  OverviewOwner,
} from "@/lib/services/agents-overview";
import type { AgentTaskRowData, OwnerFilter } from "./agents-model";
import { filterByOwner, groupByOwner } from "./agents-model";
import { OwnerGroup } from "./owner-group";

const REFRESH_MS = 60_000;

interface AgentsViewProps {
  /** ISO time the server built `overview`; relative times count from it. */
  generatedAt: string;
  overview: AgentsOverview;
  workspaceId: string;
}

interface SectionProps {
  emptyEveryone: string;
  emptyMine: string;
  filter: OwnerFilter;
  id: string;
  now: Date;
  owners: OverviewOwner[];
  rows: AgentTaskRowData[];
  title: string;
  workspaceId: string;
}

function Section({
  id,
  title,
  rows,
  owners,
  filter,
  now,
  workspaceId,
  emptyEveryone,
  emptyMine,
}: SectionProps) {
  const groups = groupByOwner(owners, rows);
  const emptyText = filter === "mine" ? emptyMine : emptyEveryone;
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-xl border border-base-300 bg-elevated"
    >
      <div className="flex items-baseline gap-2 border-base-300 border-b px-4 py-3">
        <h2 className="font-semibold text-sm" id={id}>
          {title}
        </h2>
        <span className="text-base-content/60 text-sm tabular-nums">
          {rows.length}
        </span>
      </div>
      {groups.length === 0 ? (
        <p className="px-4 py-8 text-center text-base-content/60 text-sm">
          {emptyText}
        </p>
      ) : (
        <div className="divide-y divide-base-300">
          {groups.map((group) => (
            <OwnerGroup
              key={group.owner.userId}
              now={now}
              owner={group.owner}
              rows={group.rows}
              workspaceId={workspaceId}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export function AgentsView({
  workspaceId,
  overview,
  generatedAt,
}: AgentsViewProps) {
  const router = useRouter();
  const [filter, setFilter] = React.useState<OwnerFilter>("everyone");
  const now = React.useMemo(() => new Date(generatedAt), [generatedAt]);

  // Workspace changes arrive through RealtimeProvider. This poll also catches
  // an agent that goes quiet: "working now" expires with no write to broadcast.
  // It also refreshes when the tab comes back, since the poll skips hidden tabs.
  React.useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") {
        router.refresh();
      }
    };
    const timer = setInterval(refreshIfVisible, REFRESH_MS);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [router]);

  const changeFilter = React.useCallback(
    (value: string) => setFilter(value as OwnerFilter),
    []
  );

  const viewerId = overview.owners.find((o) => o.isMe)?.userId ?? null;
  const working = filterByOwner(overview.working, filter, viewerId).map(
    (row): AgentTaskRowData => ({ kind: "working", row })
  );
  const assigned = filterByOwner(overview.assigned, filter, viewerId).map(
    (row): AgentTaskRowData => ({ kind: "assigned", row })
  );
  const done = filterByOwner(overview.done, filter, viewerId).map(
    (row): AgentTaskRowData => ({ kind: "done", row })
  );

  const shared = {
    filter,
    now,
    owners: overview.owners,
    workspaceId,
  };

  return (
    <div className="max-w-5xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <RobotIcon className="size-5 text-primary" weight="fill" />
            <h1 className="font-semibold text-lg">Agents</h1>
          </div>
          <p className="max-w-2xl text-base-content/60 text-sm">
            What agents are working on, what is assigned to them and what they
            finished. Agents register themselves when they connect. Only
            projects you can open are shown.
          </p>
        </div>
        <Select onValueChange={changeFilter} value={filter}>
          <SelectTrigger aria-label="Whose agents" className="w-36" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="everyone">Everyone</SelectItem>
            <SelectItem value="mine">Only mine</SelectItem>
          </SelectContent>
        </Select>
      </header>

      <Section
        emptyEveryone="No agent is working right now."
        emptyMine="None of your agents are working right now."
        id="agents-working"
        rows={working}
        title="Working now"
        {...shared}
      />
      <Section
        emptyEveryone="No open tasks are assigned to agents."
        emptyMine="No open tasks are assigned to your agents."
        id="agents-assigned"
        rows={assigned}
        title="Assigned to agents"
        {...shared}
      />
      <Section
        emptyEveryone="Agents haven't finished any tasks in the last 7 days."
        emptyMine="Your agents haven't finished any tasks in the last 7 days."
        id="agents-done"
        rows={done}
        title="Done by agents (last 7 days)"
        {...shared}
      />
    </div>
  );
}
