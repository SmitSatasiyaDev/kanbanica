import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, boolean, json, integer, index, unique } from "drizzle-orm/pg-core";
import { task } from "./task";

export const comment = pgTable(
  "comment",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    parentCommentId: text("parent_comment_id"),
    authorId: text("author_id").notNull(),
    // Set when an agent wrote the comment (authorId then holds the agent's
    // owner). Plain text, no FK: a deleted agent leaves "Deleted agent" behind.
    agentId: text("agent_id"),
    body: json("body").notNull(),
    isDeleted: boolean("is_deleted").notNull().default(false),
    isResolved: boolean("is_resolved").notNull().default(false),
    resolvedBy: text("resolved_by"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("comment_task_id_idx").on(t.taskId),
    // Lets the session sweep check that no comment was written by a session.
    index("comment_agent_id_idx")
      .on(t.agentId)
      .where(sql`${t.agentId} is not null`),
  ],
);

export const commentReaction = pgTable("comment_reaction", {
  id: text("id").primaryKey(),
  commentId: text("comment_id")
    .notNull()
    .references(() => comment.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  emoji: text("emoji").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique("comment_reaction_unique").on(t.commentId, t.userId, t.emoji)]);

export const activityLog = pgTable(
  "activity_log",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    // Set when an agent caused the event (userId then holds its owner). Plain
    // text, no FK. Written via meta.agentId, see lib/activity-log.ts.
    agentId: text("agent_id"),
    eventType: text("event_type").notNull(),
    meta: json("meta").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("activity_log_task_id_idx").on(t.taskId),
    // Lets the session sweep check that no activity row names a session.
    index("activity_log_agent_id_idx")
      .on(t.agentId)
      .where(sql`${t.agentId} is not null`),
    // The Agents page "done by agents" read: status changes made by an agent.
    index("activity_log_agent_status_idx")
      .on(t.createdAt)
      .where(sql`${t.agentId} is not null and ${t.eventType} = 'status_changed'`),
  ],
);

export const taskAttachment = pgTable(
  "task_attachment",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    commentId: text("comment_id").references(() => comment.id),
    uploadedBy: text("uploaded_by").notNull(),
    fileName: text("file_name").notNull(),
    fileUrl: text("file_url").notNull(),
    fileSize: integer("file_size").notNull(),
    mimeType: text("mime_type").notNull(),
    // Inline images embedded in a comment/note body (rendered inside the note,
    // excluded from the task "Attachments" file section). Regular uploads = false.
    isInline: boolean("is_inline").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("task_attachment_task_id_idx").on(t.taskId)],
);
