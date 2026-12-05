"use client";

import { CopyIcon } from "@phosphor-icons/react";
import Link from "next/link";
import type { TaskLinksView } from "@/lib/services/task-link-service";
import { duplicateCue, HIDDEN_DUPLICATE_TEXT } from "@/lib/task-duplicate-cue";
import { cn } from "@/lib/utils";

/**
 * A small "Duplicate of #N" line under a task's title, so the cue sits next to
 * the title and status and not only in the Links section. It links to the
 * original when the viewer can open it; when the original is in a project they
 * can't open, it says so and links nowhere. Renders nothing for any other task.
 */
export function TaskDuplicateLine({
  links,
  workspaceId,
  className,
}: {
  links: TaskLinksView;
  workspaceId: string;
  className?: string;
}) {
  const cue = duplicateCue(links);
  if (!cue) {
    return null;
  }
  return (
    <p
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-xs text-base-content/60",
        className
      )}
    >
      <CopyIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {cue.kind === "visible" ? (
        <span className="min-w-0 truncate">
          Duplicate of{" "}
          <Link
            className="rounded-sm text-base-content underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100"
            href={`/${workspaceId}/task/${cue.taskId}`}
          >
            #{cue.seqNumber} {cue.title}
          </Link>
        </span>
      ) : (
        <span>{HIDDEN_DUPLICATE_TEXT}</span>
      )}
    </p>
  );
}
