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
import { epicChipTitle, epicFullLabel } from "@/lib/epics-ui";
import { cn } from "@/lib/utils";

// The ring constant comes first: it carries `rounded-sm`, which the chip's
// own `rounded-md` must replace. The number never shrinks (`#12` keeps its
// width) and the chip keeps room for the icon and the number (`min-w-14`), so
// a long title is the only thing that is cut.
const CHIP_CLASS = cn(
  INDICATOR_FOCUS_RING,
  "inline-flex min-w-14 max-w-full shrink items-center gap-1 rounded-md bg-base-200 px-1.5 py-px text-2xs text-base-content"
);

// The Epic icon on the chip's grey fill. The type color (`text-warning`) is
// 3.19:1 on white but 2.9:1 on the chip fill in the light theme, so the icon
// is mixed toward black there (5:1 or more). Dark keeps the type color.
const CHIP_ICON_CLASS =
  "size-3 text-[color:color-mix(in_oklab,var(--color-warning)_70%,black)] dark:text-warning";

/**
 * The epic a card belongs to, on a row, a card or the detail header: the
 * Epic icon, `#12` in the text color (4.5:1) and the title cut to 24
 * characters, whole in the tooltip.
 *
 * `compact` drops the title for a narrow row: icon and number, with the title
 * in the tooltip. Without `href` it is not a link, so a row can keep opening
 * its own task on click; it takes keyboard focus so the tooltip opens for
 * keyboard and touch. With `href` it is a link to the epic.
 */
export function EpicChip({
  epic,
  href,
  compact = false,
  className,
}: {
  epic: EpicRef;
  href?: string;
  compact?: boolean;
  className?: string;
}) {
  const full = epicFullLabel(epic);
  const content = (
    <>
      <TaskTypeIcon className={CHIP_ICON_CLASS} type="epic" />
      <span className="shrink-0">#{epic.seqNumber}</span>
      {compact ? null : (
        <span className="min-w-0 truncate">{epicChipTitle(epic.title)}</span>
      )}
    </>
  );
  const chipClass = cn(
    CHIP_CLASS,
    compact && "min-w-0 shrink-0",
    href && "hover:underline",
    className
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Link
            aria-label={`Epic ${full}`}
            className={chipClass}
            href={href}
            onClick={(e) => e.stopPropagation()}
          >
            {content}
          </Link>
        ) : (
          <span
            aria-label={`Epic ${full}`}
            className={chipClass}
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
