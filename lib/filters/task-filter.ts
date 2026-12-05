// Shared task-filter predicate used by the List, Board, and Calendar views so
// the four common filters (search / status / priority / assignee) behave
// identically everywhere instead of being re-implemented per view.
//
// Custom field filters/search extend this same predicate rather than adding a
// second filtering system — see lib/custom-fields/filters.ts for the per-type
// operator semantics this delegates to.

import type { CustomFieldRow } from "@/app/actions/custom-field";
import { describeCustomFieldValue } from "@/lib/custom-fields/column-display";
import {
  type CustomFieldFilters,
  matchesCustomFieldFilters,
} from "@/lib/custom-fields/filters";
import type { LinkSummary } from "@/lib/services/task-link-service";

export const LINK_FILTER_OPTIONS = [
  "has_pr",
  "has_links",
  "duplicate",
] as const;
export type LinkFilterOption = (typeof LINK_FILTER_OPTIONS)[number];

export function isLinkFilterOption(value: unknown): value is LinkFilterOption {
  return (LINK_FILTER_OPTIONS as readonly unknown[]).includes(value);
}

// The Epic facet's value for a card with no epic.
export const NO_EPIC_FILTER_VALUE = "none";

export interface TaskFilterState {
  assigneeFilter: string[]; // user IDs, plus the literal "unassigned"
  customFieldFilters?: CustomFieldFilters; // keyed by custom field id
  // Epic ids, plus "none" for a card with no epic. A card matches when it
  // meets any pick; empty or missing = off.
  epicFilter?: string[];
  // A task matches when it meets any picked option; empty or missing = off.
  linkFilter?: LinkFilterOption[];
  priorityFilter: string[]; // "NONE" | "LOW" | "MEDIUM" | "HIGH" | "URGENT"
  searchQuery: string;
  statusFilter: string[]; // status IDs
  typeFilter?: string[]; // card types: "task" | "feature" | "bug" | ...
}

// The minimal task shape the filters read.
export type FilterableTask = {
  title: string;
  statusId: string | null;
  priority: string;
  assignees: { userId: string }[];
  customFieldValues?: Record<string, unknown>;
  type?: string;
  externalRef?: string | null;
  // The epic the viewer can see for this card, null when it has none or the
  // epic is trashed or in a project they can't open.
  epicId?: string | null;
  linkSummary?: LinkSummary;
};

function matchesLinkFilter(
  summary: LinkSummary | undefined,
  options: readonly LinkFilterOption[]
): boolean {
  if (!summary) {
    return false;
  }
  return options.some((option) => {
    if (option === "has_pr") {
      return summary.pullRequests > 0;
    }
    if (option === "has_links") {
      return summary.linkedTasks > 0;
    }
    return summary.isDuplicate;
  });
}

type SearchMember = {
  userId: string;
  name: string | null;
  email: string | null;
};

export function matchesTaskFilters(
  t: FilterableTask,
  f: TaskFilterState,
  customFields: CustomFieldRow[] = [],
  members: SearchMember[] = []
): boolean {
  const query = f.searchQuery.trim().toLowerCase();
  if (query) {
    const titleMatch = t.title.toLowerCase().includes(query);
    const refMatch = t.externalRef?.toLowerCase().includes(query) ?? false;
    const customFieldMatch = customFields.some((field) => {
      const text = describeCustomFieldValue(
        field,
        t.customFieldValues?.[field.id],
        members
      );
      return text?.toLowerCase().includes(query);
    });
    if (!(titleMatch || refMatch || customFieldMatch)) {
      return false;
    }
  }
  if (f.statusFilter.length > 0 && !f.statusFilter.includes(t.statusId ?? "")) {
    return false;
  }
  if (
    f.typeFilter &&
    f.typeFilter.length > 0 &&
    !f.typeFilter.includes(t.type ?? "task")
  ) {
    return false;
  }
  if (f.epicFilter && f.epicFilter.length > 0) {
    const epicId = t.epicId ?? null;
    const matches =
      epicId === null
        ? f.epicFilter.includes(NO_EPIC_FILTER_VALUE)
        : f.epicFilter.includes(epicId);
    if (!matches) {
      return false;
    }
  }
  if (
    f.linkFilter &&
    f.linkFilter.length > 0 &&
    !matchesLinkFilter(t.linkSummary, f.linkFilter)
  ) {
    return false;
  }
  if (f.priorityFilter.length > 0 && !f.priorityFilter.includes(t.priority)) {
    return false;
  }
  if (f.assigneeFilter.length > 0) {
    const hasUnassigned = f.assigneeFilter.includes("unassigned");
    const userIds = f.assigneeFilter.filter((a) => a !== "unassigned");
    const assigneeIds = t.assignees.map((a) => a.userId);
    const matchUnassigned = hasUnassigned && assigneeIds.length === 0;
    const matchUser =
      userIds.length > 0 && assigneeIds.some((id) => userIds.includes(id));
    if (!matchUnassigned && !matchUser) {
      return false;
    }
  }
  if (!matchesCustomFieldFilters(t.customFieldValues, f.customFieldFilters)) {
    return false;
  }
  return true;
}

export function filterTasks<T extends FilterableTask>(
  tasks: T[],
  f: TaskFilterState,
  customFields: CustomFieldRow[] = [],
  members: SearchMember[] = []
): T[] {
  return tasks.filter((t) => matchesTaskFilters(t, f, customFields, members));
}
