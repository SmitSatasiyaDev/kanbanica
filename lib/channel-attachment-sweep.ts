import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  or,
  type SQL,
} from "drizzle-orm";
import { channelMessage, channelMessageAttachment } from "@/db/schema";
import { db } from "@/lib/db";
import { deleteAttachmentFiles } from "@/lib/storage-cleanup";

// A channel upload has no message until the person sends it. One that is still
// unsent after this long was abandoned (the composer was closed, the file was
// removed from the draft, the page was left).
export const UNSENT_CHANNEL_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
export const CHANNEL_SWEEP_BATCH = 500;
// A run stops after this many batches; the next daily run continues.
export const CHANNEL_SWEEP_MAX_BATCHES = 20;

// Deletes the channel attachment rows nobody can reach any more, storage first
// (`deleteAttachmentFiles`, 50 files at a time): each file goes before its row,
// and only the rows whose file is gone are deleted. A row whose file still
// won't delete stays for the next run. Two kinds of rows:
//   - uploads never sent (no message after 24 h);
//   - files of a deleted message whose storage delete failed when it was
//     deleted (`deleteChannelMessage` keeps such a row).
// The batch is read `FOR UPDATE SKIP LOCKED` in a transaction, so a send that
// links one of these rows at the same moment waits and then finds the row gone,
// instead of linking a row whose file was just deleted. Only the attachment
// rows are locked (`of`), because the message is on the nullable side of a left
// join. Batches walk the ids upward, so a kept row is not read again in the
// same run. `where` narrows the sweep (tests use it). Returns counts only.
export async function sweepChannelAttachments(
  opts: {
    batchSize?: number;
    maxBatches?: number;
    now?: Date;
    where?: SQL;
  } = {}
): Promise<{ found: number; removed: number; kept: number }> {
  const batchSize = opts.batchSize ?? CHANNEL_SWEEP_BATCH;
  const maxBatches = opts.maxBatches ?? CHANNEL_SWEEP_MAX_BATCHES;
  const cutoff = new Date(
    (opts.now ?? new Date()).getTime() - UNSENT_CHANNEL_UPLOAD_TTL_MS
  );
  const totals = { found: 0, removed: 0, kept: 0 };

  let afterId: string | undefined;
  for (let run = 0; run < maxBatches; run += 1) {
    const batch = await db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: channelMessageAttachment.id,
          fileUrl: channelMessageAttachment.fileUrl,
        })
        .from(channelMessageAttachment)
        .leftJoin(
          channelMessage,
          eq(channelMessageAttachment.messageId, channelMessage.id)
        )
        .where(
          and(
            or(
              and(
                isNull(channelMessageAttachment.messageId),
                lt(channelMessageAttachment.createdAt, cutoff)
              ),
              eq(channelMessage.isDeleted, true)
            ),
            afterId ? gt(channelMessageAttachment.id, afterId) : undefined,
            opts.where
          )
        )
        .orderBy(asc(channelMessageAttachment.id))
        .limit(batchSize)
        .for("update", { of: channelMessageAttachment, skipLocked: true });
      if (rows.length === 0) {
        return { rows, removed: 0 };
      }
      const removable = await deleteAttachmentFiles(rows);
      if (removable.length > 0) {
        await tx
          .delete(channelMessageAttachment)
          .where(inArray(channelMessageAttachment.id, removable));
      }
      return { rows, removed: removable.length };
    });

    totals.found += batch.rows.length;
    totals.removed += batch.removed;
    totals.kept += batch.rows.length - batch.removed;
    if (batch.rows.length < batchSize) {
      break;
    }
    afterId = batch.rows[batch.rows.length - 1].id;
  }
  return totals;
}
