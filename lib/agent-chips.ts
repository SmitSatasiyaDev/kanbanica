// Pure, client-safe. The few fields the agent chips on List rows, Board cards
// and Sprint rows read, trimmed from an agent assignee so no Date or owner
// detail crosses to the client with every task.

export type AgentChipData = {
  agentId: string;
  ended: boolean;
  name: string;
  working: { live: boolean } | null;
};

// Takes any agent assignee (it has more fields than a chip needs) or nothing.
export function toAgentChips(
  agents: readonly AgentChipData[] | undefined
): AgentChipData[] {
  return (agents ?? []).map((a) => ({
    agentId: a.agentId,
    name: a.name,
    ended: a.ended,
    working: a.working ? { live: a.working.live } : null,
  }));
}
