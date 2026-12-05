import { and, asc, eq, inArray } from "drizzle-orm";
import { comment, task, taskAttachment } from "@/db/schema";
import { db } from "@/lib/db";
import { deleteAttachmentFiles } from "@/lib/storage-cleanup";
import { notDeleted } from "@/lib/task-visibility";

export const DELETED_COMMENT_SWEEP_BATCH = 500;

// A deleted comment keeps its row (a tombstone) and its attachment rows when
// the storage delete of a file failed. The files are no longer listed or
// readable, so nobody retries them. This does: it selects those rows on live
// tasks (trashed tasks go with their own permanent delete), deletes each file
// first, and deletes only the rows whose file is gone. A row whose file still
// won't delete stays for the next run. Returns counts only.
export async function sweepDeletedCommentAttachments(
  opts: { limit?: number } = {}
): Promise<{ found: number; removed: number; kept: number }> {
  const rows = await db
    .select({ id: taskAttachment.id, fileUrl: taskAttachment.fileUrl })
    .from(taskAttachment)
    .innerJoin(comment, eq(taskAttachment.commentId, comment.id))
    .innerJoin(task, eq(taskAttachment.taskId, task.id))
    .where(and(eq(comment.isDeleted, true), notDeleted()))
    .orderBy(asc(taskAttachment.id))
    .limit(opts.limit ?? DELETED_COMMENT_SWEEP_BATCH);
  if (rows.length === 0) {
    return { found: 0, removed: 0, kept: 0 };
  }

  const removable = await deleteAttachmentFiles(rows);
  if (removable.length > 0) {
    await db
      .delete(taskAttachment)
      .where(inArray(taskAttachment.id, removable));
  }
  return {
    found: rows.length,
    removed: removable.length,
    kept: rows.length - removable.length,
  };
}
