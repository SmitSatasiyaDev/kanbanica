import { UserAvatar } from "@/components/common/user-avatar";
import type { OverviewOwner } from "@/lib/services/agents-overview";
import type { AgentTaskRowData } from "./agent-task-row";
import { AgentTaskRow } from "./agent-task-row";

interface OwnerGroupProps {
  now: Date;
  owner: OverviewOwner;
  rows: AgentTaskRowData[];
  workspaceId: string;
}

export function ownerGroupTitle(owner: OverviewOwner): string {
  if (owner.isMe) {
    return "Your agents";
  }
  return `${owner.name ?? "Deleted User"}'s agents`;
}

export function OwnerGroup({ owner, rows, now, workspaceId }: OwnerGroupProps) {
  const title = ownerGroupTitle(owner);
  return (
    <div>
      <div className="flex items-center gap-2 border-base-300 border-b bg-base-200/40 px-4 py-2">
        <UserAvatar image={owner.image} name={owner.name} size="xs" />
        <h3 className="min-w-0 truncate font-medium text-xs">{title}</h3>
        <span className="text-base-content/60 text-xs tabular-nums">
          {rows.length}
        </span>
      </div>
      <ul className="divide-y divide-base-300/60">
        {rows.map((data) => (
          <AgentTaskRow
            data={data}
            key={`${data.kind}-${data.row.taskId}-${
              data.kind === "assigned" ? "" : data.row.agentId
            }`}
            now={now}
            workspaceId={workspaceId}
          />
        ))}
      </ul>
    </div>
  );
}
