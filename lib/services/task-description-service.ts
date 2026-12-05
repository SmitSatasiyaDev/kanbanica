import { createId } from "@paralleldrive/cuid2";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { task, taskAttachment, taskDescriptionSnapshot } from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { db } from "@/lib/db";
import type { Doc, DocNode, SectionOutcome } from "@/lib/description-sections";
import {
  appendBlocks,
  asDoc,
  DESCRIPTION_TOO_LONG_ERROR,
  DESCRIPTION_UNREADABLE_ERROR,
  editSection,
  headingKey,
  MAX_DESCRIPTION_JSON_LENGTH,
  MAX_SECTION_HEADING_LENGTH,
  normalizeHeading,
  SECTION_HEADING_ERROR,
} from "@/lib/description-sections";
import { extractInlineAttachmentIds, extractMentionIds } from "@/lib/notes";
import { createNotifications } from "@/lib/notifications/create-notification";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";
import {
  actorAgentId,
  actorDisplayName,
  READ_ONLY_ERROR,
  withActorSource,
} from "@/lib/services/actor";
import { actorRequireEditAccess } from "@/lib/services/actor-access";
import {
  resolveTaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import { deleteAttachmentFiles } from "@/lib/storage-cleanup";
import { notDeleted } from "@/lib/task-visibility";

export type DescriptionEdit =
  | { kind: "append"; blocks: DocNode[] }
  | {
      kind: "section";
      heading: string;
      blocks: DocNode[];
      mode: "replace" | "append";
    };

type EditResult =
  | { ok: true; changed: boolean; outcome: SectionOutcome }
  | { error: string };

type Committed =
  | { error: string }
  | {
      changed: false;
      outcome: SectionOutcome;
    }
  | {
      changed: true;
      outcome: SectionOutcome;
      title: string;
      // The edited section's heading as the document spells it ("" for an append).
      heading: string;
      oldDescription: unknown;
      newDoc: Doc;
      dropped: { id: string; fileUrl: string }[];
    };

// Adds blocks to a task's description, or edits one section of it, without
// touching the rest. The row is read FOR UPDATE and written in the same
// transaction. Two concurrent edits run one after the other, so two appends
// both keep their text; two replaces of the same section keep the later one.
// Needs Edit.
//
// Inline images and files are deleted only when they sat in a block this edit
// removed and the new document no longer links them. Appends delete nothing.
// They go after the commit, storage first, as `updateTask` does.
export async function updateTaskDescription(
  actor: Actor,
  taskId: string,
  edit: DescriptionEdit
): Promise<EditResult> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }

  // The real location comes from the task row, never from the caller.
  const ctx = await resolveTaskContext(taskId, actor);
  if (!ctx) {
    return { error: "Task not found" };
  }
  const { workspaceId, spaceId, listId } = ctx;

  const err = await actorRequireEditAccess(actor, workspaceId, spaceId);
  if (err) {
    return err;
  }

  if (
    edit.kind === "section" &&
    (!headingKey(edit.heading) ||
      normalizeHeading(edit.heading).length > MAX_SECTION_HEADING_LENGTH)
  ) {
    return { error: SECTION_HEADING_ERROR };
  }

  const committed: Committed = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ description: task.description, title: task.title })
      .from(task)
      .where(and(eq(task.id, taskId), notDeleted()))
      .for("update");
    if (!row) {
      return { error: "Task not found" };
    }

    const current = asDoc(row.description);
    if (!current) {
      return { error: DESCRIPTION_UNREADABLE_ERROR };
    }

    let merged: {
      doc: Doc;
      outcome: SectionOutcome;
      removed: DocNode[];
      heading: string;
    };
    if (edit.kind === "append") {
      merged = {
        doc: appendBlocks(current, edit.blocks),
        outcome: "appended",
        removed: [],
        heading: "",
      };
    } else {
      merged = editSection(current, edit.heading, edit.blocks, edit.mode);
    }

    const serialized = JSON.stringify(merged.doc);
    if (serialized === JSON.stringify(current)) {
      return { changed: false, outcome: merged.outcome };
    }
    if (serialized.length > MAX_DESCRIPTION_JSON_LENGTH) {
      return { error: DESCRIPTION_TOO_LONG_ERROR };
    }

    // Inline ids in the removed blocks that nothing in the new document links.
    const kept = new Set(extractInlineAttachmentIds(merged.doc));
    const candidates = extractInlineAttachmentIds({
      type: "doc",
      content: merged.removed,
    }).filter((id) => !kept.has(id));
    const dropped =
      candidates.length === 0
        ? []
        : await tx
            .select({ id: taskAttachment.id, fileUrl: taskAttachment.fileUrl })
            .from(taskAttachment)
            .where(
              and(
                eq(taskAttachment.taskId, taskId),
                eq(taskAttachment.isInline, true),
                isNull(taskAttachment.commentId),
                inArray(taskAttachment.id, candidates)
              )
            );

    // Snapshot the previous description before overwriting.
    if (row.description) {
      await tx
        .insert(taskDescriptionSnapshot)
        .values({
          id: createId(),
          taskId,
          content: row.description as Record<string, unknown>,
          savedBy: actor.userId,
          savedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: taskDescriptionSnapshot.taskId,
          set: {
            content: row.description as Record<string, unknown>,
            savedBy: actor.userId,
            savedAt: new Date(),
          },
        });
    }
    await tx
      .update(task)
      .set({
        description: merged.doc as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(task.id, taskId));

    return {
      changed: true,
      outcome: merged.outcome,
      title: row.title,
      heading: merged.heading,
      oldDescription: row.description,
      newDoc: merged.doc,
      dropped,
    };
  });

  if ("error" in committed) {
    return committed;
  }
  if (!committed.changed) {
    return { ok: true, changed: false, outcome: committed.outcome };
  }

  // The write is committed: delete the storage object, then the row, of each
  // inline attachment the edit dropped. A row goes only once its storage object
  // is gone, so a failed storage delete keeps the row. This function only ever
  // sweeps the images its own edit dropped, so the next full description save
  // (`updateTask`) is what picks a kept row up. Any failure here is logged: the
  // edit is committed and must not look failed, or skip the activity row,
  // mentions and refresh below.
  if (committed.dropped.length > 0) {
    try {
      const removable = await deleteAttachmentFiles(committed.dropped);
      if (removable.length > 0) {
        await db
          .delete(taskAttachment)
          .where(inArray(taskAttachment.id, removable));
      }
    } catch (error) {
      console.error("[task-description] inline image cleanup failed", error);
    }
  }

  await writeActivityLog(
    taskId,
    actor.userId,
    "description_updated",
    withActorSource(
      actor,
      edit.kind === "append"
        ? { edit: "append" }
        : {
            edit: "section",
            heading: committed.heading,
            outcome: committed.outcome,
          }
    )
  );

  // Notify only the NEWLY mentioned users (old document vs new).
  const oldMentions = extractMentionIds(committed.oldDescription);
  const addedMentions = extractMentionIds(committed.newDoc).filter(
    (id) => !oldMentions.includes(id)
  );
  if (addedMentions.length > 0) {
    createNotifications({
      workspaceId,
      actorId: actor.userId,
      actorAgentId: actorAgentId(actor),
      recipientIds: addedMentions,
      triggerType: "mention_description",
      entityType: "TASK",
      entityId: taskId,
      title: `${actorDisplayName(actor)} mentioned you in the description of "${committed.title}"`,
      muteCheckEntityIds: [taskId],
    });
  }

  void refreshWorkspace(
    workspaceId,
    taskRevalidatePaths({ workspaceId, spaceId, listId }),
    { taskId }
  );
  return { ok: true, changed: true, outcome: committed.outcome };
}
