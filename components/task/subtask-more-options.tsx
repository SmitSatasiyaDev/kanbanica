"use client";

import { cn } from "@/lib/utils";

/**
 * The link under a quick "Add subtask" field that opens the full create form
 * for the same subtask. The quick field only sets a title, so a card template
 * that requires a priority, an assignee or a section needs this form.
 */
export function SubtaskMoreOptions({
  onClick,
  disabled,
  className,
}: {
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      className={cn(
        "w-fit rounded-md px-1 py-1 text-base-content/70 text-xs underline underline-offset-2 transition-colors hover:text-base-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      More options
    </button>
  );
}
