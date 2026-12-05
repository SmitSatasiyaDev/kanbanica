import { createId } from "@paralleldrive/cuid2";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  notInArray,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  agent,
  comment,
  commentReaction,
  taskAttachment,
  taskWatcher,
  user,
} from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { commentMarkers, normalizeAgentFields } from "@/lib/author";
import { db } from "@/lib/db";
import {
  extractInlineAttachmentIds,
  extractMentionIds,
  toTiptapDoc,
} from "@/lib/notes";
import { createNotifications } from "@/lib/notifications/create-notification";
import { getWorkspaceMembership } from "@/lib/permissions";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import {
  type Actor,
  actorAgentId,
  actorDisplayName,
  READ_ONLY_ERROR,
  withActorSource,
} from "@/lib/services/actor";
import { actorCanAccessSpace } from "@/lib/services/actor-access";
import { deleteStoredFiles } from "@/lib/services/attachment-service";
import {
  resolveCommentContext,
  resolveTaskContext,
  type TaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import { storage } from "@/lib/storage";
import { deleteAttachmentFiles } from "@/lib/storage-cleanup";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CommentAttachment {
  fileName: string;
  fileSize: number;
  fileUrl: string;
  id: string;
  mimeType: string;
  url: string;
}

export interface CommentWithReplies {
  // Set when an agent wrote the comment; `authorId` is then the agent's owner.
  agentId: string | null;
  agentImage: string | null;
  // "agent" (named) or "session"; null for people and for a deleted agent.
  agentKind: string | null;
  agentName: string | null;
  // A session's named agent. The id with a null name means that agent was
  // deleted ("via Deleted agent").
  agentParentId: string | null;
  agentParentName: string | null;
  attachments: CommentAttachment[];
  authorEmail: string | null;
  authorId: string;
  authorImage: string | null;
  authorName: string | null;
  body: unknown;
  createdAt: Date;
  editedAt: Date | null;
  id: string;
  isDeleted: boolean;
  isResolved: boolean;
  parentCommentId: string | null;
  reactions: { emoji: string; userIds: string[]; count: number }[];
  replies: CommentWithReplies[];
  resolvedAt: Date | null;
  resolvedBy: string | null;
  taskId: string;
}

// An image that was already uploaded to storage and whose `noteImage` node is
// already in the comment body. The comment and its attachment rows are then
// written in one transaction (see createComment).
export type InlineImageInput = {
  attachmentId: string;
  storageKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  alt?: string;
};

export type CommentServiceError = { error: string };

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Comments use "Unauthorized" when the caller cannot see the task's project.
async function requireSpaceAccess(
  actor: Actor,
  workspaceId: string,
  spaceId: string
): Promise<CommentServiceError | null> {
  const accessible = await actorCanAccessSpace(actor, workspaceId, spaceId);
  if (!accessible) {
    return { error: "Unauthorized" };
  }
  return null;
}

// `taskId` lets an open task detail view skip refetching for other tasks. The
// location always comes from the task's own context.
function revalidateTask(ctx: TaskContext) {
  void refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), {
    taskId: ctx.taskId,
  });
}

// Extract plain text from Tiptap JSON for push notification body preview
function tiptapToPlainText(node: unknown, depth = 0): string {
  if (!node || typeof node !== "object") {
    return "";
  }
  const n = node as {
    type?: string;
    text?: string;
    content?: unknown[];
    attrs?: { label?: unknown };
  };
  if (n.text) {
    return n.text;
  }
  if (n.type === "mention" && typeof n.attrs?.label === "string") {
    return `@${n.attrs.label}`;
  }
  if (n.content) {
    return n.content.map((c) => tiptapToPlainText(c, depth + 1)).join("");
  }
  return "";
}

type CommentRow = {
  id: string;
  taskId: string;
  parentCommentId: string | null;
  authorId: string;
  authorName: string | null;
  authorEmail: string | null;
  authorImage: string | null;
  agentId: string | null;
  agentName: string | null;
  agentImage: string | null;
  agentKind: string | null;
  agentParentId: string | null;
  agentParentName: string | null;
  body: unknown;
  isDeleted: boolean;
  isResolved: boolean;
  resolvedBy: string | null;
  resolvedAt: Date | null;
  editedAt: Date | null;
  createdAt: Date;
};

// A session's named agent, for "via <agent>".
const parentAgent = alias(agent, "parent_agent");

const commentColumns = {
  id: comment.id,
  taskId: comment.taskId,
  parentCommentId: comment.parentCommentId,
  authorId: comment.authorId,
  authorName: user.name,
  authorEmail: user.email,
  authorImage: user.image,
  agentId: comment.agentId,
  agentName: agent.name,
  agentImage: agent.image,
  agentKind: agent.kind,
  agentParentId: agent.parentAgentId,
  agentParentName: parentAgent.name,
  body: comment.body,
  isDeleted: comment.isDeleted,
  isResolved: comment.isResolved,
  resolvedBy: comment.resolvedBy,
  resolvedAt: comment.resolvedAt,
  editedAt: comment.editedAt,
  createdAt: comment.createdAt,
};

// Loads a task's comments as a tree (replies nested under their parent) with
// reactions and attachments. No permission check: callers must have done it.
//
// With `limit`, only the newest `limit` comments are loaded (still returned
// oldest first). A reply whose parent fell outside that window is returned at
// the top level so it is not lost; it keeps its `parentCommentId`.
export async function loadComments(
  taskId: string,
  opts: { limit?: number } = {}
): Promise<CommentWithReplies[]> {
  const baseQuery = db
    .select(commentColumns)
    .from(comment)
    .leftJoin(user, eq(comment.authorId, user.id))
    .leftJoin(agent, eq(comment.agentId, agent.id))
    .leftJoin(parentAgent, eq(agent.parentAgentId, parentAgent.id))
    .where(eq(comment.taskId, taskId));

  // Fetch the comments for this task (flat)
  let rows: Awaited<typeof baseQuery>;
  if (opts.limit === undefined) {
    rows = await baseQuery.orderBy(asc(comment.createdAt));
  } else {
    const newest = await baseQuery
      .orderBy(desc(comment.createdAt))
      .limit(opts.limit);
    rows = [...newest].reverse();
  }
  return assembleComments(rows, opts.limit !== undefined);
}

// Where the next page of older comments starts: the database's own text form
// of the oldest loaded comment's timestamp (no precision lost) and its id.
export type CommentPageKey = { createdAt: string; id: string };

// One page of a task's comments, newest first by window and oldest first within
// it. `before` continues from the key a previous page returned. `nextKey` is
// null when there is nothing older.
export async function loadCommentsPage(
  taskId: string,
  opts: { limit: number; before?: CommentPageKey }
): Promise<{ comments: CommentWithReplies[]; nextKey: CommentPageKey | null }> {
  const conditions = [eq(comment.taskId, taskId)];
  if (opts.before) {
    conditions.push(
      sql`(${comment.createdAt}, ${comment.id}) < (${opts.before.createdAt}::timestamptz, ${opts.before.id})`
    );
  }
  const found = await db
    .select({
      ...commentColumns,
      createdKey: sql<string>`${comment.createdAt}::text`,
    })
    .from(comment)
    .leftJoin(user, eq(comment.authorId, user.id))
    .leftJoin(agent, eq(comment.agentId, agent.id))
    .leftJoin(parentAgent, eq(agent.parentAgentId, parentAgent.id))
    .where(and(...conditions))
    .orderBy(desc(comment.createdAt), desc(comment.id))
    .limit(opts.limit + 1);

  const hasMore = found.length > opts.limit;
  const newest = found.slice(0, opts.limit);
  const oldest = newest[newest.length - 1];
  const comments = await assembleComments([...newest].reverse(), true);
  return {
    comments,
    nextKey:
      hasMore && oldest
        ? { createdAt: oldest.createdKey, id: oldest.id }
        : null,
  };
}

async function assembleComments(
  rows: CommentRow[],
  windowed: boolean
): Promise<CommentWithReplies[]> {
  const reactionMap = new Map<string, Map<string, string[]>>();
  const allCommentIds = rows.map((r) => r.id);
  const reactionRows =
    allCommentIds.length > 0
      ? await db
          .select({
            commentId: commentReaction.commentId,
            emoji: commentReaction.emoji,
            userId: commentReaction.userId,
          })
          .from(commentReaction)
          .where(inArray(commentReaction.commentId, allCommentIds))
      : [];

  for (const r of reactionRows) {
    if (!reactionMap.has(r.commentId)) {
      reactionMap.set(r.commentId, new Map());
    }
    const emojiMap = reactionMap.get(r.commentId)!;
    if (!emojiMap.has(r.emoji)) {
      emojiMap.set(r.emoji, []);
    }
    emojiMap.get(r.emoji)!.push(r.userId);
  }

  function buildReactions(commentId: string) {
    const emojiMap = reactionMap.get(commentId);
    if (!emojiMap) {
      return [];
    }
    return Array.from(emojiMap.entries()).map(([emoji, userIds]) => ({
      emoji,
      userIds,
      count: userIds.length,
    }));
  }

  // Fetch attachments for all comments
  const attachmentRows =
    allCommentIds.length > 0
      ? await db
          .select({
            id: taskAttachment.id,
            commentId: taskAttachment.commentId,
            fileName: taskAttachment.fileName,
            fileUrl: taskAttachment.fileUrl,
            mimeType: taskAttachment.mimeType,
            fileSize: taskAttachment.fileSize,
            isInline: taskAttachment.isInline,
          })
          .from(taskAttachment)
          .where(inArray(taskAttachment.commentId, allCommentIds))
          .orderBy(asc(taskAttachment.createdAt))
      : [];

  const attachmentUrls = await Promise.all(
    attachmentRows.map((a) => storage.url(a.fileUrl))
  );
  const attachmentMap = new Map<string, CommentAttachment[]>();
  for (let i = 0; i < attachmentRows.length; i++) {
    const a = attachmentRows[i];
    if (!a.commentId) {
      continue;
    }
    // Inline images are rendered inside the note body — keep them out of the
    // attachment grid so they aren't shown twice.
    if (a.isInline) {
      continue;
    }
    if (!attachmentMap.has(a.commentId)) {
      attachmentMap.set(a.commentId, []);
    }
    attachmentMap.get(a.commentId)!.push({
      id: a.id,
      fileName: a.fileName,
      fileUrl: a.fileUrl,
      mimeType: a.mimeType,
      fileSize: a.fileSize,
      url: attachmentUrls[i],
    });
  }

  // Build tree: top-level comments first, then nest replies
  const byId = new Map<string, CommentWithReplies>();
  for (const row of rows) {
    byId.set(row.id, {
      ...row,
      authorName: row.authorName ?? "Deleted User",
      authorEmail: row.authorEmail ?? null,
      authorImage: row.authorImage ?? null,
      ...normalizeAgentFields({
        agentId: row.agentId,
        agentName: row.agentName,
        agentImage: row.agentImage,
      }),
      // Session fields only mean something for an agent author.
      agentKind: row.agentId ? row.agentKind : null,
      agentParentId: row.agentId ? row.agentParentId : null,
      agentParentName: row.agentId ? row.agentParentName : null,
      body: row.body,
      reactions: buildReactions(row.id),
      // A deleted comment keeps its row when a file delete failed; the file
      // is then no longer listed or linked.
      attachments: row.isDeleted ? [] : (attachmentMap.get(row.id) ?? []),
      replies: [],
    });
  }

  const topLevel: CommentWithReplies[] = [];
  for (const row of rows) {
    const node = byId.get(row.id)!;
    const parent = row.parentCommentId ? byId.get(row.parentCommentId) : null;
    if (parent) {
      parent.replies.push(node);
    } else if (!row.parentCommentId || windowed) {
      // Without a limit a missing parent just drops the reply (as before); with
      // a limit the parent may be outside the window, so keep the reply.
      topLevel.push(node);
    }
  }

  return topLevel;
}

// ─── listComments ─────────────────────────────────────────────────────────────

// Comments on a task. Reading is allowed for read-only tokens.
export async function listComments(
  actor: Actor,
  taskId: string,
  opts: { limit?: number } = {}
): Promise<{ ok: true; comments: CommentWithReplies[] } | CommentServiceError> {
  // Access is checked against the space the task is really in.
  const ctx = await resolveTaskContext(taskId, actor);
  if (!ctx) {
    return { error: "Task not found" };
  }

  const err = await requireSpaceAccess(actor, ctx.workspaceId, ctx.spaceId);
  if (err) {
    return err;
  }

  return { ok: true, comments: await loadComments(taskId, opts) };
}

// ─── createComment ────────────────────────────────────────────────────────────

export type CreateCommentInput = {
  body: unknown;
  parentCommentId?: string;
  // Already-uploaded images (MCP). When present the comment and the attachment
  // rows are inserted in one transaction with `commentId` already set.
  inlineImages?: InlineImageInput[];
};

// The mention_comment notification, shared by a new comment (every mention in
// it) and an edited one (only the newly added mentions).
function notifyCommentMentions(p: {
  actor: Actor;
  body: unknown;
  recipientIds: string[];
  taskId: string;
  taskTitle: string;
  workspaceId: string;
}): void {
  if (p.recipientIds.length === 0) {
    return;
  }
  const actorName = actorDisplayName(p.actor);
  const commentText = tiptapToPlainText(p.body).trim();
  createNotifications({
    workspaceId: p.workspaceId,
    actorId: p.actor.userId,
    actorAgentId: actorAgentId(p.actor),
    recipientIds: p.recipientIds,
    triggerType: "mention_comment",
    entityType: "TASK",
    entityId: p.taskId,
    title: `${actorName} mentioned you in "${p.taskTitle}"`,
    body: commentText ? commentText.slice(0, 160) : undefined,
    muteCheckEntityIds: [p.taskId],
    pushTitle: p.taskTitle,
    pushBody: commentText
      ? `${actorName}: ${commentText.slice(0, 120)}${commentText.length > 120 ? "…" : ""}`
      : actorName,
    pushUrl: `/${p.workspaceId}/task/${p.taskId}`,
  });
}

// Adds a comment. Needs View on the task's project; with `inlineImages` the
// upload rule also applies (ACTIVE workspace member who is not a GUEST).
//
// If `inlineImages` is given and anything fails, the stored files for this call
// are deleted so no orphan files are left behind.
export async function createComment(
  actor: Actor,
  taskId: string,
  input: CreateCommentInput
): Promise<{ ok: true; commentId: string } | CommentServiceError> {
  const result = await createCommentInner(actor, taskId, input);
  if ("error" in result && input.inlineImages?.length) {
    await deleteStoredFiles(input.inlineImages.map((img) => img.storageKey));
  }
  return result;
}

async function createCommentInner(
  actor: Actor,
  taskId: string,
  input: CreateCommentInput
): Promise<{ ok: true; commentId: string } | CommentServiceError> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }

  const { body, parentCommentId, inlineImages } = input;

  // The real location comes from the task row.
  const ctx = await resolveTaskContext(taskId, actor);
  if (!ctx) {
    return { error: "Task not found" };
  }
  const { workspaceId, spaceId } = ctx;

  const err = await requireSpaceAccess(actor, workspaceId, spaceId);
  if (err) {
    return err;
  }

  if (inlineImages?.length) {
    // Upload rule: images need an ACTIVE, non-guest member (same as the
    // attachments upload route).
    const membership = await getWorkspaceMembership(actor.userId, workspaceId);
    if (!membership || membership.role === "GUEST") {
      return { error: "Forbidden" };
    }
    // The files must live under this task's storage folder.
    const prefix = `attachments/${workspaceId}/${taskId}/`;
    if (inlineImages.some((img) => !img.storageKey.startsWith(prefix))) {
      return { error: "Invalid image" };
    }
  }

  // A reply must point at a comment on this same task.
  let parentAuthorId: string | null = null;
  if (parentCommentId) {
    const [parent] = await db
      .select({ authorId: comment.authorId })
      .from(comment)
      .where(and(eq(comment.id, parentCommentId), eq(comment.taskId, taskId)))
      .limit(1);
    if (!parent) {
      return { error: "Parent comment not found" };
    }
    parentAuthorId = parent.authorId;
  }

  const taskTitle = ctx.title;

  const actorName = actorDisplayName(actor);
  const commentText = tiptapToPlainText(body).trim();
  const pushBody = commentText
    ? `${actorName}: ${commentText.slice(0, 120)}${commentText.length > 120 ? "…" : ""}`
    : actorName;
  const pushUrl = `/${workspaceId}/task/${taskId}`;

  const id = createId();
  const now = new Date();

  const commentRow = {
    id,
    taskId,
    parentCommentId: parentCommentId ?? null,
    authorId: actor.userId,
    agentId: actorAgentId(actor),
    body,
    isDeleted: false,
    isResolved: false,
    createdAt: now,
    updatedAt: now,
  };

  if (inlineImages?.length) {
    // Comment and image rows go in together, with the images already linked to
    // the comment. Otherwise a description save could sweep the unlinked inline
    // rows between the two writes.
    try {
      await db.transaction(async (tx) => {
        await tx.insert(comment).values(commentRow);
        await tx.insert(taskAttachment).values(
          inlineImages.map((img) => ({
            id: img.attachmentId,
            taskId,
            commentId: id,
            uploadedBy: actor.userId,
            fileName: img.fileName,
            fileUrl: img.storageKey,
            fileSize: img.size,
            mimeType: img.mimeType,
            isInline: true,
            createdAt: now,
          }))
        );
      });
    } catch {
      return { error: "Could not post the comment." };
    }
  } else {
    await db.insert(comment).values(commentRow);

    // Link any inline images (uploaded during compose, commentId still null) to
    // this comment so they're cleaned up when the comment is edited/deleted.
    const inlineImageIds = extractInlineAttachmentIds(body);
    if (inlineImageIds.length > 0) {
      await db
        .update(taskAttachment)
        .set({ commentId: id })
        .where(
          and(
            eq(taskAttachment.taskId, taskId),
            eq(taskAttachment.isInline, true),
            isNull(taskAttachment.commentId),
            inArray(taskAttachment.id, inlineImageIds)
          )
        );
    }
  }

  void writeActivityLog(
    taskId,
    actor.userId,
    "comment_added",
    withActorSource(actor, { comment_id: id })
  );

  // Fire-and-forget notifications
  const watchers = await db
    .select({ userId: taskWatcher.userId })
    .from(taskWatcher)
    .where(eq(taskWatcher.taskId, taskId));

  const watcherIds = watchers.map((w) => w.userId);

  const commentPreview = commentText ? commentText.slice(0, 160) : undefined;

  // Comment added notification to all watchers
  createNotifications({
    workspaceId,
    actorId: actor.userId,
    actorAgentId: actorAgentId(actor),
    recipientIds: watcherIds,
    triggerType: "comment_added",
    entityType: "TASK",
    entityId: taskId,
    title: `${actorName} commented on "${taskTitle}"`,
    body: commentPreview,
    muteCheckEntityIds: [taskId],
    pushTitle: taskTitle,
    pushBody,
    pushUrl,
  });

  // Reply notification to parent comment author
  if (parentAuthorId) {
    createNotifications({
      workspaceId,
      actorId: actor.userId,
      actorAgentId: actorAgentId(actor),
      recipientIds: [parentAuthorId],
      triggerType: "comment_reply",
      entityType: "TASK",
      entityId: taskId,
      title: `${actorName} replied to your comment on "${taskTitle}"`,
      body: commentPreview,
      muteCheckEntityIds: [taskId],
      pushTitle: taskTitle,
      pushBody,
      pushUrl,
    });
  }

  // Mention notifications
  notifyCommentMentions({
    actor,
    workspaceId,
    taskId,
    taskTitle,
    body,
    recipientIds: extractMentionIds(body),
  });

  revalidateTask(ctx);

  return { ok: true, commentId: id };
}

// ─── editComment ──────────────────────────────────────────────────────────────

export const COMMENT_NOT_FOUND_ERROR = "Comment not found";
export const COMMENT_EDIT_OWN_ERROR = "You can only edit your own comments";

// Key order is not stable across a jsonb round trip, so compare with sorted
// keys. Undefined values are skipped, as JSON drops them.
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(",")}}`;
  }
  return value === undefined ? "null" : JSON.stringify(value);
}

// Appends the old body's top-level image and file nodes after the new content,
// so a text edit never drops what `add_comment` attached. A node the new body
// already holds (same attachment id) is not added twice.
function withKeptImages(oldBody: unknown, newBody: unknown): unknown {
  const next = newBody as { type?: unknown; content?: unknown } | null;
  const old = toTiptapDoc(oldBody) as { content?: unknown } | null;
  if (
    !next ||
    typeof next !== "object" ||
    next.type !== "doc" ||
    !Array.isArray(next.content) ||
    !old ||
    typeof old !== "object" ||
    !Array.isArray(old.content)
  ) {
    return newBody;
  }
  const present = new Set(extractInlineAttachmentIds(newBody));
  const kept = old.content.filter((node) => {
    const n = node as {
      type?: string;
      attrs?: { attachmentId?: unknown };
    } | null;
    const type = n?.type;
    const attachmentId = n?.attrs?.attachmentId;
    return (
      (type === "noteImage" || type === "noteFile") &&
      !(typeof attachmentId === "string" && present.has(attachmentId))
    );
  });
  if (kept.length === 0) {
    return newBody;
  }
  return { ...next, content: [...next.content, ...kept] };
}

export type EditCommentResult =
  | { ok: true; changed: boolean; taskId: string; workspaceId: string }
  | CommentServiceError;

// Replaces a comment's body. A web actor may edit comments written by their own
// agents (author id match); an MCP actor only the ones its own identity wrote
// (`commentMarkers(...).isMe`). A deleted or missing comment is "not found" for
// everyone. Only newly added @mentions are notified. `keepImages` carries the
// old body's image and file nodes over (MCP text edits).
export async function editComment(
  actor: Actor,
  commentId: string,
  body: unknown,
  opts: { keepImages?: boolean } = {}
): Promise<EditCommentResult> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }

  // The location comes from the comment's own task, never from the caller.
  const existing = await resolveCommentContext(commentId, actor);
  if (!existing || existing.isDeleted) {
    return { error: COMMENT_NOT_FOUND_ERROR };
  }

  const err = await requireSpaceAccess(
    actor,
    existing.workspaceId,
    existing.spaceId
  );
  if (err) {
    return err;
  }

  const mine =
    actor.source === "web"
      ? existing.authorId === actor.userId
      : commentMarkers(
          { authorId: existing.authorId, agentId: existing.agentId },
          { userId: actor.userId, agentId: actorAgentId(actor) ?? null }
        ).isMe;
  if (!mine) {
    return { error: COMMENT_EDIT_OWN_ERROR };
  }

  const nextBody = opts.keepImages ? withKeptImages(existing.body, body) : body;
  const { taskId, workspaceId } = existing;

  if (canonicalJson(nextBody) === canonicalJson(existing.body)) {
    return { ok: true, changed: false, taskId, workspaceId };
  }

  await db
    .update(comment)
    .set({ body: nextBody, editedAt: new Date(), updatedAt: new Date() })
    .where(eq(comment.id, commentId));

  // Reconcile inline images. Link any newly-added ones (uploaded during the
  // edit, still unlinked) to this comment.
  const newImageIds = extractInlineAttachmentIds(nextBody);
  if (newImageIds.length > 0) {
    await db
      .update(taskAttachment)
      .set({ commentId })
      .where(
        and(
          eq(taskAttachment.taskId, taskId),
          eq(taskAttachment.isInline, true),
          isNull(taskAttachment.commentId),
          inArray(taskAttachment.id, newImageIds)
        )
      );
  }

  // Delete inline images that were removed from the body (their storage object
  // + row). Scoped to THIS comment's inline images only: never touches other
  // images or file attachments.
  const orphanRows = await db
    .select({ id: taskAttachment.id, fileUrl: taskAttachment.fileUrl })
    .from(taskAttachment)
    .where(
      and(
        eq(taskAttachment.commentId, commentId),
        eq(taskAttachment.isInline, true),
        ...(newImageIds.length > 0
          ? [notInArray(taskAttachment.id, newImageIds)]
          : [])
      )
    );
  // A row goes only once its storage object is gone; a failed storage delete
  // keeps the row (the next edit of this comment sweeps it again). The edit is
  // committed, so any failure here is logged and must not fail it.
  if (orphanRows.length > 0) {
    try {
      const removable = await deleteAttachmentFiles(orphanRows);
      if (removable.length > 0) {
        await db
          .delete(taskAttachment)
          .where(inArray(taskAttachment.id, removable));
      }
    } catch (error) {
      console.error("[comment] inline image cleanup failed", error);
    }
  }

  // Notify only mentions the old body did not have.
  const before = new Set(extractMentionIds(existing.body));
  const addedMentions = extractMentionIds(nextBody).filter(
    (id) => !before.has(id)
  );
  notifyCommentMentions({
    actor,
    workspaceId,
    taskId,
    taskTitle: existing.title,
    body: nextBody,
    recipientIds: addedMentions,
  });

  revalidateTask(existing);
  return { ok: true, changed: true, taskId, workspaceId };
}
