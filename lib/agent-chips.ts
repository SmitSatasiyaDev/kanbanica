// Pure, client-safe. The few fields the agent chips on List rows, Board cards
// and Sprint rows read, trimmed from an agent assignee so no Date or owner
// detail crosses to the client with every task.

import { WORK_LIVE_MS } from "@/lib/agent-limits";
import { userInitials } from "@/lib/priority-config";

export type AgentChipData = {
  agentId: string;
  ended: boolean;
  name: string;
  // A claim on the task, or null. `lastSeenAt` is an ISO string: whether the
  // claim still counts as live depends on the clock of whoever is looking, so
  // the client works it out (see `isAgentLive`), not the server.
  working: { lastSeenAt: string | null } | null;
};

// What the loader gives us: an agent assignee, or anything with the same
// fields. Dates are accepted as Date or ISO string.
type ChipSource = {
  agentId: string;
  ended: boolean;
  name: string;
  working: { lastSeenAt: Date | string | null } | null;
};

export function toAgentChips(
  agents: readonly ChipSource[] | undefined
): AgentChipData[] {
  return (agents ?? []).map((a) => ({
    agentId: a.agentId,
    name: a.name,
    ended: a.ended,
    working: a.working
      ? {
          lastSeenAt: a.working.lastSeenAt
            ? new Date(a.working.lastSeenAt).toISOString()
            : null,
        }
      : null,
  }));
}

/**
 * True while an agent counts as "working now" at `nowMs`: it has a claim, the
 * session has not ended, and the claim was seen within WORK_LIVE_MS
 * (inclusive, the same rule as the server's `isWorkLive`). A claim that lapses
 * while a page stays open turns off on the next tick.
 */
export function isAgentLive(
  agent: {
    ended: boolean;
    working: { lastSeenAt: Date | string | null } | null;
  },
  nowMs: number
): boolean {
  // Like the server's `isWorkLive`: a claim that was never seen is not live.
  if (agent.ended || !agent.working?.lastSeenAt) {
    return false;
  }
  const seen = new Date(agent.working.lastSeenAt).getTime();
  return Number.isFinite(seen) && nowMs - seen <= WORK_LIVE_MS;
}

/**
 * Initials for a group of agent names, two characters each. Sessions often
 * share a prefix ("Claude Code (api)", "Claude Code (docs)"), so names whose
 * initials collide use the first letter of the first word plus the first
 * letter of the last word, which is the part that differs. If that still
 * collides, a digit is appended in order. Names that do not collide keep their
 * usual initials.
 */
export function agentInitials(names: readonly string[]): string[] {
  const base = names.map((n) => userInitials(n));
  const count = new Map<string, number>();
  for (const b of base) {
    count.set(b, (count.get(b) ?? 0) + 1);
  }
  const first = names.map((n, i) => {
    if ((count.get(base[i]) ?? 0) < 2) {
      return base[i];
    }
    const words = n
      .replace(/[()[\]{}]/gu, " ")
      .split(/[\s._-]+/u)
      .filter(Boolean);
    if (words.length < 2) {
      return base[i];
    }
    return `${words[0][0]}${words.at(-1)?.[0] ?? ""}`.toUpperCase();
  });
  const seen = new Map<string, number>();
  return first.map((initials) => {
    const n = (seen.get(initials) ?? 0) + 1;
    seen.set(initials, n);
    const total = first.filter((f) => f === initials).length;
    return total > 1 && n > 1 ? `${initials[0]}${n}` : initials;
  });
}

/**
 * How many people and agents to draw in a cell that cannot grow. People and
 * agents share one budget and one "+N" that covers whatever is left out. With
 * no agents the people keep their own limit, as before. With agents, at most
 * `maxAgents` agents show and the people fill the rest of `maxTotal`, so a
 * crowded task can never push past its cell.
 */
export function splitBubbles(
  people: number,
  agents: number,
  opts: { maxTotal: number; maxAgents: number; maxPeopleAlone: number }
): { people: number; agents: number; hidden: number } {
  if (agents === 0) {
    const shown = Math.min(people, opts.maxPeopleAlone);
    return { people: shown, agents: 0, hidden: people - shown };
  }
  const agentSlots = Math.min(agents, opts.maxAgents);
  const peopleSlots = Math.min(people, Math.max(0, opts.maxTotal - agentSlots));
  return {
    people: peopleSlots,
    agents: agentSlots,
    hidden: people - peopleSlots + (agents - agentSlots),
  };
}
