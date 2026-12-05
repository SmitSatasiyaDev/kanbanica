// What the "Duplicate of" line under a task's title says. Pure and
// client-safe, so it is tested apart from the component.

import type { TaskLinksView } from "@/lib/services/task-link-service";

export type DuplicateCue =
  | { kind: "visible"; taskId: string; seqNumber: number; title: string }
  | { kind: "hidden" }
  | null;

export const HIDDEN_DUPLICATE_TEXT =
  "Duplicate of a task in a project you can't open";

/**
 * `links.hiddenDuplicateOf` is true when the task is a duplicate and its
 * original is in a project the viewer can't open.
 */
export function duplicateCue(links: TaskLinksView): DuplicateCue {
  if (links.duplicateOf) {
    return {
      kind: "visible",
      taskId: links.duplicateOf.taskId,
      seqNumber: links.duplicateOf.seqNumber,
      title: links.duplicateOf.title,
    };
  }
  return links.hiddenDuplicateOf ? { kind: "hidden" } : null;
}
