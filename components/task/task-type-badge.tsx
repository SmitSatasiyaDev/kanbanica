"use client";

import {
  BugIcon,
  CheckSquareIcon,
  FlaskIcon,
  LightningIcon,
  type Icon as PhosphorIcon,
  SparkleIcon,
  WrenchIcon,
} from "@phosphor-icons/react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  isTaskType,
  TASK_TYPE_LABELS,
  TASK_TYPES,
  type TaskType,
} from "@/lib/task-types";
import { cn } from "@/lib/utils";

// A ring for the keyboard only, so a focused indicator (icon or count) is
// visible on light and dark. Shared with the link indicators.
export const INDICATOR_FOCUS_RING =
  "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100";

export const TASK_TYPE_ICONS: Record<TaskType, PhosphorIcon> = {
  task: CheckSquareIcon,
  feature: SparkleIcon,
  bug: BugIcon,
  chore: WrenchIcon,
  spike: FlaskIcon,
  epic: LightningIcon,
};

// Icon color per type, from the theme tokens so it follows light and dark.
// Icons need 3:1 against the surface. Never use these for text: the success,
// warning and info tokens measure under 4.5:1 on a light surface, so a type's
// label is set in the text color and the icon beside it carries the hue.
export const TASK_TYPE_COLOR: Record<TaskType, string> = {
  task: "text-base-content/60",
  feature: "text-success",
  bug: "text-error",
  chore: "text-base-content/60",
  spike: "text-info",
  // A fixed semantic token, so Epic doesn't change with the workspace accent
  // and stays apart from Feature (success). Warning is 3:1 or more on
  // base-100 in both themes (3.19:1 on white), but not on the grey chip fill
  // (base-200) in the light theme: the epic chip darkens its icon there.
  epic: "text-warning",
};

// The same hues as a CSS value, for places that paint with `style` (a row's
// accent bar). `task` and `chore` stay a soft neutral.
export const TASK_TYPE_ACCENT: Record<TaskType, string> = {
  task: "color-mix(in oklab, var(--color-base-content) 40%, transparent)",
  feature: "var(--color-success)",
  bug: "var(--color-error)",
  chore: "color-mix(in oklab, var(--color-base-content) 40%, transparent)",
  spike: "var(--color-info)",
  epic: "var(--color-warning)",
};

// One option per type, with its icon, for the Type facet on List and Board.
export const TASK_TYPE_FILTER_OPTIONS = TASK_TYPES.map((type) => {
  const TypeIcon = TASK_TYPE_ICONS[type];
  return {
    value: type,
    label: TASK_TYPE_LABELS[type],
    icon: <TypeIcon className={cn("size-3.5", TASK_TYPE_COLOR[type])} />,
  };
});

export function TaskTypeIcon({
  type,
  className,
}: {
  type: TaskType;
  className?: string;
}) {
  const TypeIcon = TASK_TYPE_ICONS[type];
  return (
    <TypeIcon
      aria-hidden="true"
      className={cn("size-3.5 shrink-0", TASK_TYPE_COLOR[type], className)}
    />
  );
}

/**
 * The type's icon in its color. `task` shows nothing unless `showTask`, so an
 * old board looks the same as before. Without `withLabel` the label sits in a
 * tooltip and in the accessible name, and the icon takes keyboard focus so the
 * tooltip opens for keyboard and touch. With `withLabel` the icon keeps the
 * type's color and the label is set in the text color (4.5:1 on both themes).
 *
 * `reserveSlot` keeps the icon's width when there is nothing to show, so rows
 * of mixed types start their titles at the same place.
 */
export function TaskTypeBadge({
  type,
  showTask = false,
  withLabel = false,
  reserveSlot = false,
  className,
}: {
  type: string | null | undefined;
  showTask?: boolean;
  withLabel?: boolean;
  reserveSlot?: boolean;
  className?: string;
}) {
  const known: TaskType = isTaskType(type) ? type : "task";
  if (known === "task" && !showTask) {
    return reserveSlot ? (
      <span aria-hidden="true" className="size-3.5 shrink-0" />
    ) : null;
  }
  const label = TASK_TYPE_LABELS[known];

  if (withLabel) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 text-xs font-medium text-base-content",
          className
        )}
      >
        <TaskTypeIcon type={known} />
        {label}
      </span>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the icon is the only place the type's name shows on a row, so it takes focus to open its tooltip for keyboard and touch */}
        <span
          aria-label={label}
          className={cn(
            "inline-flex shrink-0 items-center",
            INDICATOR_FOCUS_RING,
            className
          )}
          role="img"
          tabIndex={0}
        >
          <TaskTypeIcon type={known} />
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
