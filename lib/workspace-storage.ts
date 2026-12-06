import { and, eq, isNull, like, or } from "drizzle-orm";
import {
  agent,
  channel,
  channelMessage,
  channelMessageAttachment,
  task,
  taskAttachment,
} from "@/db/schema";
import { db } from "@/lib/db";
import { escapeLike } from "@/lib/like";
import { storage } from "@/lib/storage";
import {
  isMissingFileError,
  STORAGE_DELETE_BATCH,
} from "@/lib/storage-cleanup";

// Where the channel upload route stores a workspace's files.
function channelKeyPrefix(workspaceId: string): string {
  return `channels/${workspaceId}/`;
}

// Deletes every stored file that belongs to a workspace, before the workspace
// rows are deleted. The rows are the only holders of the storage keys and the
// database cascade never touches storage, so a workspace delete without this
// leaves its files unreachable. It covers:
//   - task attachments and inline images, trashed tasks included;
//   - channel message attachments, including uploads that were never sent
//     (they have no message, so they are found by the `channels/<id>/` prefix);
//   - agent avatars.
//
// Callers delete the workspace rows only when `failed` is 0. A file that is
// already missing counts as deleted, so retrying after a partial failure is
// safe. Keys are never logged.
export async function deleteWorkspaceFiles(
  workspaceId: string
): Promise<{ total: number; failed: number }> {
  const taskFiles = await db
    .select({ fileUrl: taskAttachment.fileUrl })
    .from(taskAttachment)
    .innerJoin(task, eq(taskAttachment.taskId, task.id))
    .where(eq(task.workspaceId, workspaceId));

  // A channel attachment row has no workspace column: it reaches the workspace
  // through its message and channel. An unsent upload has no message, so the
  // left joins keep it and its key prefix finds it.
  const channelFiles = await db
    .select({ fileUrl: channelMessageAttachment.fileUrl })
    .from(channelMessageAttachment)
    .leftJoin(
      channelMessage,
      eq(channelMessageAttachment.messageId, channelMessage.id)
    )
    .leftJoin(channel, eq(channelMessage.channelId, channel.id))
    .where(
      or(
        eq(channel.workspaceId, workspaceId),
        like(
          channelMessageAttachment.fileUrl,
          `${channelKeyPrefix(workspaceId)}%`
        )
      )
    );

  const agentImages = await db
    .select({ image: agent.image })
    .from(agent)
    .where(eq(agent.workspaceId, workspaceId));

  const keys = [
    ...taskFiles.map((f) => f.fileUrl),
    ...channelFiles.map((f) => f.fileUrl),
    ...agentImages.flatMap(({ image }) => (image ? [image] : [])),
  ];

  let failed = 0;
  for (let i = 0; i < keys.length; i += STORAGE_DELETE_BATCH) {
    const results = await Promise.allSettled(
      keys
        .slice(i, i + STORAGE_DELETE_BATCH)
        // An async callback turns a synchronous throw into a rejection.
        .map(async (key) => storage.delete(key))
    );
    failed += results.filter(
      (r) => r.status === "rejected" && !isMissingFileError(r.reason)
    ).length;
  }

  if (failed > 0) {
    console.error(
      `[workspace-storage] ${failed} of ${keys.length} file(s) of workspace ${workspaceId} could not be deleted from storage`
    );
  }
  return { total: keys.length, failed };
}

// Deletes the channel upload rows that were never sent (no message) for a
// workspace, found by their key prefix. Sent rows go with the workspace
// cascade; unsent ones have no link to the workspace, so they would outlive it
// (file name, uploader id) until the daily sweep. Call it after
// `deleteWorkspaceFiles` returned `failed: 0`, which already removed their files.
//
// It never throws: a row left behind is removed by the sweep, which treats an
// already-missing file as deleted.
export async function deleteUnsentChannelUploads(
  workspaceId: string
): Promise<void> {
  try {
    await db
      .delete(channelMessageAttachment)
      .where(
        and(
          isNull(channelMessageAttachment.messageId),
          like(
            channelMessageAttachment.fileUrl,
            `${escapeLike(channelKeyPrefix(workspaceId))}%`
          )
        )
      );
  } catch (err) {
    console.error(
      `[workspace-storage] could not delete the unsent upload rows of workspace ${workspaceId}`,
      err
    );
  }
}
