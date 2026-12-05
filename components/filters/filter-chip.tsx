"use client";

import { XIcon } from "@phosphor-icons/react";

/**
 * Active-filter chip with a remove button. Shared by the list/board filter
 * toolbars and the search omnibox (extracted from ListFilterToolbar).
 */
export function FilterChip({
  label,
  onRemove,
}: {
  label: string;
  onRemove: () => void;
}) {
  return (
    <span className="flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 py-0.5 pl-2.5 pr-1.5 text-xs text-primary">
      {label}
      {/* Below sm the tap area is 36px square. Negative margins keep the pill
          as high as before; the icon stays where it was. */}
      <button
        aria-label={`Remove ${label}`}
        className="-my-2 -mr-3 flex size-9 items-center justify-center rounded-full transition-colors hover:text-primary/60 sm:m-0 sm:size-auto sm:rounded-none"
        onClick={onRemove}
        type="button"
      >
        <XIcon className="size-3" />
      </button>
    </span>
  );
}
