import { and, asc, gt, inArray, isNull, lt } from "drizzle-orm";
import { channelMessageAttachment } from "@/db/schema";
import { db } from "@/lib/db";
import { deleteAttachmentFiles } from "@/lib/storage-cleanup";

// A channel upload has no message until the person sends it. One that is still
// unsent after this long was abandoned (the composer was closed, the file was
// removed from the draft, the page was left).
export const UNSENT_CHANNEL_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
export const UNSENT_CHANNEL_SWEEP_BATCH = 500;

// Deletes abandoned channel uploads, storage first (`deleteAttachmentFiles`):
// each file goes before its row, and only the rows whose file is gone are
// deleted. A row whose file still won't delete stays for the next run. The
// batch is read `FOR UPDATE SKIP LOCKED` in a transaction, so a send that links
// one of these rows at the same moment waits and then finds the row gone,
// instead of linking a row whose file was just deleted. Batches walk the ids
// upward, so a kept row is not read again in the same run. Returns counts only.
export async function sweepUnsentChannelAttachments(
  opts: { batchSize?: number; now?: Date } = {}
): Promise<{ found: number; removed: number; kept: number }> {
  const batchSize = opts.batchSize ?? UNSENT_CHANNEL_SWEEP_BATCH;
  const cutoff = new Date(
    (opts.now ?? new Date()).getTime() - UNSENT_CHANNEL_UPLOAD_TTL_MS
  );
  const totals = { found: 0, removed: 0, kept: 0 };

  let afterId: string | undefined;
  for (;;) {
    const batch = await db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: channelMessageAttachment.id,
          fileUrl: channelMessageAttachment.fileUrl,
        })
        .from(channelMessageAttachment)
        .where(
          and(
            isNull(channelMessageAttachment.messageId),
            lt(channelMessageAttachment.createdAt, cutoff),
            afterId ? gt(channelMessageAttachment.id, afterId) : undefined
          )
        )
        .orderBy(asc(channelMessageAttachment.id))
        .limit(batchSize)
        .for("update", { skipLocked: true });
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
