import type { Job } from "pg-boss";
import { sweepDeletedCommentAttachments } from "@/lib/deleted-comment-attachments";
import { findExpiredTrashedTaskIds, purgeTrashedTask } from "@/lib/trash";
import { trashRetentionCutoff } from "@/lib/trash-retention";
import { sweepChannelAttachments } from "@/lib/channel-attachment-sweep";

export interface TrashAutoPurgeStats {
  batches: number;
  failed: number;
  purged: number;
  skipped: number;
  /** True when the time budget ran out; the next run (or startup catch-up) continues. */
  timedOut: boolean;
}

// Permanently deletes tasks that have been in the Trash for 30+ days
// (`deletedAt <= now - 30d`). Stateless: every run re-queries by deletedAt, so a
// missed schedule slot / worker downtime is caught up by the next run — it never
// depends on pg-boss backfilling. Overlapping runs and concurrent restore /
// manual "Delete forever" are safe: purgeTrashedTask locks + re-checks each row.
export async function runTrashAutoPurge(
  opts: { batchSize?: number; budgetMs?: number; now?: Date } = {}
): Promise<TrashAutoPurgeStats> {
  const { batchSize = 100, budgetMs = 10 * 60 * 1000, now = new Date() } = opts;
  const cutoff = trashRetentionCutoff(now);
  const startedAt = Date.now();
  const stats: TrashAutoPurgeStats = {
    batches: 0,
    purged: 0,
    failed: 0,
    skipped: 0,
    timedOut: false,
  };

  let afterId: string | undefined;
  for (;;) {
    if (Date.now() - startedAt > budgetMs) {
      stats.timedOut = true;
      break;
    }
    const ids = await findExpiredTrashedTaskIds({
      cutoff,
      afterId,
      limit: batchSize,
    });
    if (ids.length === 0) {
      break;
    }
    stats.batches += 1;
    afterId = ids[ids.length - 1];

    for (const id of ids) {
      const outcome = await purgeTrashedTask(id, {
        reason: "retention",
        cutoff,
      });
      if (outcome.status === "purged") {
        stats.purged += outcome.ids.length;
      } else if (outcome.status === "failed") {
        stats.failed += 1;
      } else {
        stats.skipped += 1;
      }
    }
  }
  return stats;
}

export async function handleTrashAutoPurge(
  _jobs: Job<Record<string, never>>[]
) {
  const stats = await runTrashAutoPurge();
  console.log("[trash-auto-purge] done", stats);

  // The same daily run retries the files that a deleted comment could not
  // delete. It never fails the job: the trash purge above has already run.
  try {
    const swept = await sweepDeletedCommentAttachments();
    console.log("[trash-auto-purge] deleted-comment files", swept);
  } catch (err) {
    console.error("[trash-auto-purge] deleted-comment file sweep failed", err);
  }

  // Channel uploads that were never sent (no message after 24 h) and files of
  // deleted channel messages that could not be deleted at the time are deleted
  // the same way: file first, then the row. Counts only in the log.
  try {
    const swept = await sweepChannelAttachments();
    console.log("[trash-auto-purge] channel attachments", swept);
  } catch (err) {
    console.error("[trash-auto-purge] channel attachment sweep failed", err);
  }
}
