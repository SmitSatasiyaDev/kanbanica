"use client";

import { CopyIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * A card's key (`KAN-123`) in monospace. Pressing it copies the key and says
 * "Copied". Shown only when the workspace has a card key prefix.
 */
export function CardKeyChip({
  value,
  className,
}: {
  value: string;
  className?: string;
}) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Copied");
    } catch {
      toast.error("Couldn't copy the key");
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`Copy key ${value}`}
          className={cn(
            "inline-flex min-h-9 items-center sm:min-h-7 gap-1 rounded-md px-1.5 font-mono text-xs text-base-content transition-colors hover:bg-base-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100",
            className
          )}
          onClick={() => void copy()}
          type="button"
        >
          {value}
          <CopyIcon
            aria-hidden="true"
            className="size-3 text-base-content/60"
          />
        </button>
      </TooltipTrigger>
      <TooltipContent>Copy key</TooltipContent>
    </Tooltip>
  );
}
