import { formatDistanceToNow } from "date-fns";
// Type only: the waiting queue service imports the database, and this module
// runs in the browser.
import type { WaitingTask } from "@/lib/services/waiting-queue";

/**
 * Puts the waiting tasks first and takes them out of the rest, so a task
 * never shows twice. `waiting` keeps its own order (oldest wait first) and its
 * extra fields; `rest` keeps the order it came in.
 */
export function splitWaitingFirst<
  W extends { id: string },
  T extends { id: string },
>(waiting: W[], tasks: T[]): { waiting: W[]; rest: T[] } {
  if (waiting.length === 0) {
    return { waiting: [], rest: tasks };
  }
  const waitingIds = new Set(waiting.map((w) => w.id));
  return { waiting, rest: tasks.filter((t) => !waitingIds.has(t.id)) };
}

export interface WaitingSubLine {
  // True when an agent moved the task into the waiting status.
  byAgent: boolean;
  // The first part, up to and including the mover's name.
  lead: string;
  // The relative time after the dot; null when the lead already holds it.
  tail: string | null;
  // The whole line as plain text.
  text: string;
}

/**
 * The muted line under a waiting row: who moved the task here and how long
 * ago, or only how long it has waited when no move was recorded.
 */
export function waitingSubLine(
  waiting: Pick<WaitingTask["waiting"], "movedBy" | "since">
): WaitingSubLine {
  const relative = formatDistanceToNow(new Date(waiting.since), {
    addSuffix: true,
  });
  if (!waiting.movedBy) {
    const lead = `Waiting since ${relative}`;
    return { text: lead, lead, tail: null, byAgent: false };
  }
  const lead = `Moved here by ${waiting.movedBy.name}`;
  return {
    text: `${lead} · ${relative}`,
    lead,
    tail: relative,
    byAgent: waiting.movedBy.type === "agent",
  };
}
