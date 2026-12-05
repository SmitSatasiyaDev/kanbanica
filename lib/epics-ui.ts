// Epic text for the web: chip labels, progress lines and the Epic facet's
// options. Pure (no database import), so the client components and the tests
// share one copy.

import type { EpicProgress, EpicRef } from "@/lib/epics";
import { NO_EPIC_FILTER_VALUE } from "@/lib/filters/task-filter";

// A chip on a row or card shows the title cut to this many characters.
export const EPIC_CHIP_TITLE_LENGTH = 24;

// The title as a chip shows it: cut on whole characters (never half of a
// surrogate pair) and ended with an ellipsis when cut.
export function epicChipTitle(title: string) {
  const chars = Array.from(title);
  return chars.length > EPIC_CHIP_TITLE_LENGTH
    ? `${chars.slice(0, EPIC_CHIP_TITLE_LENGTH).join("").trimEnd()}…`
    : title;
}

// "#12 Checkout": the epic's number and its cut title.
export function epicChipLabel(epic: Pick<EpicRef, "seqNumber" | "title">) {
  return `#${epic.seqNumber} ${epicChipTitle(epic.title)}`;
}

// What a card carries about its epic, from the raw `epic_id` column and the
// summaries the viewer may see (`loadEpicSummaries`). A raw id with no summary
// (trashed, not an epic, or in a project the viewer can't open) is no epic.
// The raw id is never part of the result: `epicId` is the visible epic's own.
export function cardEpicFields(
  rawEpicId: string | null,
  summaries: ReadonlyMap<string, EpicRef>
): { epic: EpicRef | null; epicId: string | null } {
  const epic = rawEpicId ? (summaries.get(rawEpicId) ?? null) : null;
  return { epic, epicId: epic?.id ?? null };
}

// The distinct raw epic ids on these cards, for one `loadEpicSummaries` call.
export function distinctEpicIds(cards: { epicId: string | null }[]): string[] {
  return [
    ...new Set(cards.flatMap((c) => (c.epicId !== null ? [c.epicId] : []))),
  ];
}

// The accessible name and tooltip: the whole title, never cut.
export function epicFullLabel(epic: Pick<EpicRef, "seqNumber" | "title">) {
  return `#${epic.seqNumber} ${epic.title}`;
}

// 0 to 100, whole percent. An epic with no visible cards reads 0.
export function epicProgressPercent(
  progress: Pick<EpicProgress, "total" | "closed">
) {
  if (progress.total <= 0) {
    return 0;
  }
  const ratio = Math.min(progress.closed, progress.total) / progress.total;
  return Math.round(ratio * 100);
}

// "3 of 8 closed", or "No tasks yet" when no card is visible.
export function epicProgressText(
  progress: Pick<EpicProgress, "total" | "closed">
) {
  if (progress.total <= 0) {
    return "No tasks yet";
  }
  return `${progress.closed} of ${progress.total} closed`;
}

// Whether an epic has any task to list, visible or hidden. An epic with none
// shows only its empty line, so its section starts closed.
export function hasEpicTasks(detail: {
  epicProgress: EpicProgress | null;
  epicMembers: unknown[];
}) {
  return (
    detail.epicMembers.length > 0 || (detail.epicProgress?.hiddenCount ?? 0) > 0
  );
}

// The "+N in projects you can't open" line, null when nothing is hidden.
export function epicHiddenText(hiddenCount: number) {
  return hiddenCount > 0 ? `+${hiddenCount} in projects you can't open` : null;
}

// The "Showing 200 of 340" line, null when the list is complete.
export function epicShowingText(shown: number, totalMembers: number) {
  return totalMembers > shown ? `Showing ${shown} of ${totalMembers}` : null;
}

// One option per epic the viewer can see on these cards, by epic number, and
// "No epic" first. The cards only carry epics the server let through, so the
// list never names an epic the viewer can't open.
export function epicFacetOptions(
  tasks: { epic?: EpicRef | null }[]
): { value: string; label: string }[] {
  const byId = new Map<string, EpicRef>();
  for (const t of tasks) {
    if (t.epic) {
      byId.set(t.epic.id, t.epic);
    }
  }
  const epics = [...byId.values()].sort((a, b) => a.seqNumber - b.seqNumber);
  return [
    { value: NO_EPIC_FILTER_VALUE, label: "No epic" },
    ...epics.map((e) => ({ value: e.id, label: epicFullLabel(e) })),
  ];
}
