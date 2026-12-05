"use client";

import {
  CopyIcon,
  GitPullRequestIcon,
  LinkSimpleIcon,
} from "@phosphor-icons/react";
import { INDICATOR_FOCUS_RING } from "@/components/task/task-type-badge";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { LinkFilterOption } from "@/lib/filters/task-filter";
import type { LinkSummary } from "@/lib/services/task-link-service";
import type { PrState } from "@/lib/task-links";
import { cn } from "@/lib/utils";

export const PR_STATE_LABELS: Record<PrState, string> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

// Icon color per pull request state, from the theme tokens so it follows light
// and dark. A draft stays neutral, like a card with no state. Icons need 3:1
// against the surface; the success token is under 4.5:1 on a light surface, so
// a count or a state label next to the icon is set in the text color, never
// in these.
export const PR_STATE_ICON: Record<PrState, string> = {
  open: "text-success",
  draft: "text-base-content/60",
  merged: "text-info",
  closed: "text-error",
};

export const TASK_LINK_FILTER_LABELS: Record<LinkFilterOption, string> = {
  has_pr: "Has pull request",
  has_links: "Has linked tasks",
  duplicate: "Duplicate",
};

// Options for the "Links" facet on List and Board.
export const TASK_LINK_FILTER_OPTIONS = (
  [
    {
      value: "has_pr",
      icon: <GitPullRequestIcon className="size-3.5 text-base-content/60" />,
    },
    {
      value: "has_links",
      icon: <LinkSimpleIcon className="size-3.5 text-base-content/60" />,
    },
    {
      value: "duplicate",
      icon: <CopyIcon className="size-3.5 text-base-content/60" />,
    },
  ] as const
).map((option) => ({
  ...option,
  label: TASK_LINK_FILTER_LABELS[option.value],
}));

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function pullRequestLabel(count: number, state: PrState | null) {
  const base = plural(count, "pull request", "pull requests");
  if (!state) {
    return base;
  }
  const stateLabel = PR_STATE_LABELS[state].toLowerCase();
  return count === 1
    ? `${base}, ${stateLabel}`
    : `${base}, best is ${stateLabel}`;
}

function duplicateLabel(number: number | null) {
  return number === null
    ? "Duplicate of a task in a project you can't open"
    : `Duplicate of #${number}`;
}

/**
 * What a List row or Board card shows about its links: a pull request count
 * colored by the best state, a linked task count, and a "Duplicate" mark.
 * Renders nothing when the card has none of them.
 */
export function TaskLinkIndicators({
  summary,
  className,
  compactDuplicate = false,
}: {
  summary: LinkSummary | null | undefined;
  className?: string;
  /**
   * For a List row: the "Duplicate" label becomes an icon while the row's name
   * cell (an `@container`) is narrower than 28rem.
   */
  compactDuplicate?: boolean;
}) {
  if (
    !summary ||
    (summary.pullRequests === 0 &&
      summary.linkedTasks === 0 &&
      !summary.isDuplicate)
  ) {
    return null;
  }

  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      {summary.pullRequests > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the count has no other text for the state, so it takes focus to open its tooltip for keyboard and touch */}
            <span
              aria-label={pullRequestLabel(
                summary.pullRequests,
                summary.prState
              )}
              className={cn(
                "inline-flex items-center gap-0.5 text-2xs font-medium tabular-nums text-base-content",
                INDICATOR_FOCUS_RING
              )}
              role="img"
              tabIndex={0}
            >
              <GitPullRequestIcon
                aria-hidden="true"
                className={cn(
                  "size-3",
                  summary.prState
                    ? PR_STATE_ICON[summary.prState]
                    : "text-base-content/60"
                )}
              />
              {summary.pullRequests}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {pullRequestLabel(summary.pullRequests, summary.prState)}
          </TooltipContent>
        </Tooltip>
      )}
      {summary.linkedTasks > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: see the pull request count above */}
            <span
              aria-label={`Linked to ${plural(summary.linkedTasks, "task", "tasks")}`}
              className={cn(
                "inline-flex items-center gap-0.5 text-2xs font-medium tabular-nums text-base-content/60",
                INDICATOR_FOCUS_RING
              )}
              role="img"
              tabIndex={0}
            >
              <LinkSimpleIcon aria-hidden="true" className="size-3" />
              {summary.linkedTasks}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            Linked to {plural(summary.linkedTasks, "task", "tasks")}
          </TooltipContent>
        </Tooltip>
      )}
      {summary.isDuplicate && (
        <Tooltip>
          <TooltipTrigger asChild>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: see the pull request count above */}
            <span
              aria-label={duplicateLabel(summary.duplicateOfNumber)}
              className={cn("inline-flex items-center", INDICATOR_FOCUS_RING)}
              role="img"
              tabIndex={0}
            >
              {compactDuplicate && (
                <CopyIcon
                  aria-hidden="true"
                  className="size-3 text-base-content/60 @md:hidden"
                />
              )}
              <Badge
                className={cn(
                  "rounded-md border border-base-300 px-1.5 py-0.5 text-2xs font-medium text-base-content/60",
                  compactDuplicate && "hidden @md:inline-flex"
                )}
                variant="outline"
              >
                Duplicate
              </Badge>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {duplicateLabel(summary.duplicateOfNumber)}
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}
