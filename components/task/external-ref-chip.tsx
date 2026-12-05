"use client";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const CHIP_LENGTH = 16;

/**
 * A task's external ref on a row or card: the first 16 characters, and the
 * whole value in a tooltip.
 */
export function ExternalRefChip({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  const chars = Array.from(value);
  const shown =
    chars.length > CHIP_LENGTH
      ? `${chars.slice(0, CHIP_LENGTH).join("")}…`
      : value;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "inline-block min-w-0 max-w-full shrink truncate rounded-md bg-base-200 px-1.5 font-mono text-2xs text-base-content/60",
            className
          )}
        >
          {shown}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs break-all font-mono">
        {value}
      </TooltipContent>
    </Tooltip>
  );
}
