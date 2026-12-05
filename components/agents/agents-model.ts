import type {
  OverviewAssigned,
  OverviewDone,
  OverviewOwner,
  OverviewWorking,
} from "@/lib/services/agents-overview";

// Pure helpers for the Agents page: no React, no db.

export type AgentTaskRowData =
  | { kind: "working"; row: OverviewWorking }
  | { kind: "assigned"; row: OverviewAssigned }
  | { kind: "done"; row: OverviewDone };

export type OwnerFilter = "everyone" | "mine";

export interface OwnerGroupData {
  owner: OverviewOwner;
  rows: AgentTaskRowData[];
}

export function ownerGroupTitle(owner: OverviewOwner): string {
  if (owner.isMe) {
    return "Your agents";
  }
  return `${owner.name ?? "Deleted User"}'s agents`;
}

// "Only mine" keeps rows whose owner is the viewer. A viewer with no owner
// entry (no agents anywhere) has nothing of their own.
export function filterByOwner<T extends { ownerUserId: string }>(
  rows: T[],
  filter: OwnerFilter,
  viewerId: string | null
): T[] {
  if (filter === "everyone") {
    return rows;
  }
  return rows.filter((row) => row.ownerUserId === viewerId);
}

// One group per owner, in the order the overview lists owners (you first).
// An owner the overview did not list still gets a group, after the listed ones.
export function groupByOwner(
  owners: OverviewOwner[],
  rows: AgentTaskRowData[]
): OwnerGroupData[] {
  const byOwner = new Map<string, AgentTaskRowData[]>();
  for (const data of rows) {
    const list = byOwner.get(data.row.ownerUserId) ?? [];
    list.push(data);
    byOwner.set(data.row.ownerUserId, list);
  }
  const groups: OwnerGroupData[] = [];
  for (const owner of owners) {
    const list = byOwner.get(owner.userId);
    if (list) {
      groups.push({ owner, rows: list });
      byOwner.delete(owner.userId);
    }
  }
  for (const [userId, list] of byOwner) {
    groups.push({
      owner: { userId, name: null, image: null, isMe: false },
      rows: list,
    });
  }
  return groups;
}
