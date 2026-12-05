// Which status the web UI picks when it has to choose one for a person.
// Client-safe twin of the server's landing and done pickers: both go through
// the same pure `pickLandingStatus`, so a new task lands in Todo (the `todo`
// role) on the owner's nine-status template, not in Plans.

import {
  pickDoneStatus,
  pickLandingStatus,
  type StatusRole,
  type StatusType,
} from "@/lib/status-templates";

export type UiPickStatus = {
  id: string;
  type: StatusType;
  role?: StatusRole | null;
  orderIndex?: number;
};

// Statuses reach the client in board order. A caller that dropped
// `orderIndex` still gets that order from the array position.
function ranked<T extends UiPickStatus>(statuses: readonly T[]) {
  return statuses.map((s, index) => ({
    ...s,
    orderIndex: s.orderIndex ?? index,
  }));
}

/** Where a task created without a chosen status lands. */
export function landingStatusOf<T extends UiPickStatus>(
  statuses: readonly T[]
): T | undefined {
  const picked = pickLandingStatus(ranked(statuses));
  return picked ? statuses.find((s) => s.id === picked.id) : undefined;
}

/** Where a task goes when someone marks it done: Done, never Cancelled. */
export function doneStatusOf<T extends UiPickStatus>(
  statuses: readonly T[]
): T | undefined {
  const picked = pickDoneStatus(ranked(statuses));
  return picked ? statuses.find((s) => s.id === picked.id) : undefined;
}

/**
 * Where a finished task goes when someone reopens it: the landing status,
 * never a CLOSED one. With no open status it falls back to the first ACTIVE.
 */
export function reopenStatusOf<T extends UiPickStatus>(
  statuses: readonly T[]
): T | undefined {
  const landing = landingStatusOf(statuses);
  if (landing && landing.type !== "CLOSED") {
    return landing;
  }
  return statuses.find((s) => s.type === "ACTIVE");
}
