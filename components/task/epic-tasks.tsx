"use client";

import Link from "next/link";
import { StatusPill } from "@/components/task/task-links";
import { TaskTypeIcon } from "@/components/task/task-type-badge";
import { Progress } from "@/components/ui/progress";
import type { EpicMember, EpicProgress } from "@/lib/epics";
import {
  epicHiddenText,
  epicProgressPercent,
  epicProgressText,
  epicShowingText,
} from "@/lib/epics-ui";
import { cn } from "@/lib/utils";

const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100";

/**
 * An epic's tasks: a progress bar (closed over total), a row per task the
 * viewer can open, and a line for the ones in projects they can't. Rows match
 * the Links rows. `totalMembers` is the visible count behind the list, so a
 * list cut at 200 says "Showing 200 of N".
 */
export function EpicTasks({
  workspaceId,
  members,
  progress,
  totalMembers,
  hideHeader = false,
}: {
  workspaceId: string;
  members: EpicMember[];
  progress: EpicProgress;
  totalMembers?: number;
  /** Hide the built-in "Epic tasks" heading (when a parent supplies it). */
  hideHeader?: boolean;
}) {
  const percent = epicProgressPercent(progress);
  const progressText = epicProgressText(progress);
  const hiddenText = epicHiddenText(progress.hiddenCount);
  const showingText = epicShowingText(
    members.length,
    totalMembers ?? members.length
  );
  const isEmpty = members.length === 0 && progress.hiddenCount === 0;

  return (
    <div>
      {!hideHeader && (
        <div className="mb-2 flex items-center gap-2">
          <TaskTypeIcon className="size-4" type="epic" />
          <h3 className="text-sm font-semibold">Epic tasks</h3>
        </div>
      )}

      {isEmpty ? (
        <p className="text-xs text-base-content/60">
          No tasks yet. Open a task and choose this epic in its Epic field.
        </p>
      ) : (
        <>
          {progress.total > 0 && (
            <div className="mb-3 space-y-1.5">
              <Progress
                aria-label="Epic progress"
                aria-valuetext={progressText}
                className="h-1.5"
                value={percent}
              />
              <p className="text-xs text-base-content/60">{progressText}</p>
            </div>
          )}
          {members.length > 0 && (
            <ul className="space-y-1">
              {members.map((member) => (
                <li
                  className="flex items-center gap-2 rounded-md border px-2.5 py-1.5"
                  key={member.id}
                >
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                    {/* 36px to tap below sm, like the other mobile targets. */}
                    <Link
                      className={cn(
                        "flex min-h-9 min-w-0 flex-1 basis-40 items-center gap-2 rounded-sm hover:underline sm:min-h-0 sm:items-baseline",
                        FOCUS_RING
                      )}
                      href={`/${workspaceId}/task/${member.id}`}
                    >
                      <span className="shrink-0 font-mono text-xs text-base-content/60">
                        #{member.seqNumber}
                      </span>
                      <span className="truncate text-sm">{member.title}</span>
                    </Link>
                    <span className="flex min-w-0 shrink-0 items-center gap-2">
                      <StatusPill status={member.status} />
                      {member.projectName && (
                        <span className="max-w-40 truncate text-2xs text-base-content/60">
                          {member.projectName}
                        </span>
                      )}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {showingText && (
            <p className="mt-2 text-xs text-base-content/60">{showingText}</p>
          )}
          {hiddenText && (
            <p className="mt-2 text-xs text-base-content/60">{hiddenText}</p>
          )}
        </>
      )}
    </div>
  );
}
