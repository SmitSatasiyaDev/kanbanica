// Pure helpers behind the Links section of the task views, kept out of the
// component so they can be tested. Client-safe: types only from the service.

import type {
  ExternalLinkView,
  TaskLinksView,
} from "@/lib/services/task-link-service";
import type { TaskLinkKind } from "@/lib/task-links";

// The groups of task rows in the Links section.
export type TaskLinkGroup = "related" | "duplicateOf" | "duplicates";

/**
 * Which task owns a row's link and which kind it is, seen from the task being
 * viewed (`thisTaskId`) and the other end of the row (`otherTaskId`). A
 * "Duplicates" row is a copy of this task, and the copy owns the
 * `duplicate_of` link, so it is the source.
 */
export function linkEnds(
  group: TaskLinkGroup,
  thisTaskId: string,
  otherTaskId: string
): { source: string; target: string; kind: TaskLinkKind } {
  if (group === "duplicates") {
    return { source: otherTaskId, target: thisTaskId, kind: "duplicate_of" };
  }
  return {
    source: thisTaskId,
    target: otherTaskId,
    kind: group === "related" ? "relates_to" : "duplicate_of",
  };
}

/** How many links the section lists. Blockers show in Dependencies. */
export function countTaskLinks(
  links: TaskLinksView,
  externalLinks: ExternalLinkView[]
): number {
  return (
    links.relatesTo.length +
    (links.duplicateOf ? 1 : 0) +
    links.duplicates.length +
    externalLinks.length
  );
}

/**
 * The section shows when there is something to list, when hidden related or
 * duplicate links need their note, or when the viewer can add a link. Hidden
 * blockers don't count: they are not links here.
 */
export function hasLinksToShow(
  links: TaskLinksView,
  externalLinks: ExternalLinkView[],
  canEdit: boolean
): boolean {
  return (
    canEdit ||
    links.hiddenLinkCount > 0 ||
    countTaskLinks(links, externalLinks) > 0
  );
}

/** Only http and https addresses are rendered as links. */
export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//iu.test(url);
}
