"use client";

import Link from "next/link";
import {
  INDICATOR_FOCUS_RING,
  TaskTypeIcon,
} from "@/components/task/task-type-badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { EpicRef } from "@/lib/epics";
import { epicChipLabel, epicFullLabel } from "@/lib/epics-ui";
import { cn } from "@/lib/utils";

const CHIP_CLASS =
  "inline-flex min-w-0 max-w-full shrink items-center gap-1 rounded-md bg-base-200 px-1.5 py-px text-2xs text-base-content";

/**
 * The epic a card belongs to, on a row, a card or the detail header: the
 * Epic icon in its type color (3:1 on both themes) and `#12 Checkout` in the
 * text color (4.5:1), the title cut to 24 characters and whole in the tooltip.
 *
 * Without `href` it is not a link, so a row can keep opening its own task on
 * click; it takes keyboard focus so the tooltip opens for keyboard and touch.
 * With `href` it is a link to the epic.
 */
export function EpicChip({
  epic,
  href,
  className,
}: {
  epic: EpicRef;
  href?: string;
  className?: string;
}) {
  const full = epicFullLabel(epic);
  const content = (
    <>
      <TaskTypeIcon className="size-3" type="epic" />
      <span className="truncate">{epicChipLabel(epic)}</span>
    </>
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Link
            aria-label={`Epic ${full}`}
            className={cn(
              CHIP_CLASS,
              "hover:underline",
              INDICATOR_FOCUS_RING,
              className
            )}
            href={href}
            onClick={(e) => e.stopPropagation()}
          >
            {content}
          </Link>
        ) : (
          <span
            aria-label={`Epic ${full}`}
            className={cn(CHIP_CLASS, INDICATOR_FOCUS_RING, className)}
            role="img"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the chip cuts the title, so it takes focus to open the whole title in its tooltip for keyboard and touch
            tabIndex={0}
          >
            {content}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs break-words">
        <span className="block min-w-0 whitespace-normal break-words text-center">
          Epic {full}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
