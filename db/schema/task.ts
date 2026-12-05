import { sql } from "drizzle-orm";
import { type AnyPgColumn, check, date, pgEnum, pgTable, text, timestamp, integer, boolean, json, index, unique, uniqueIndex } from "drizzle-orm/pg-core";
import type { ExternalLinkKind, PrState, TaskLinkKind } from "@/lib/task-links";
import type { TaskType } from "@/lib/task-types";
import { workspace } from "./workspace";
import { space } from "./space";
import { list, listStatus } from "./list";

export const priorityEnum = pgEnum("priority", ["NONE", "LOW", "MEDIUM", "HIGH", "URGENT"]);
export const dependencyTypeEnum = pgEnum("dependency_type", ["BLOCKED_BY"]);

export const task = pgTable(
  "task",
  {
    id: text("id").primaryKey(),
    seqNumber: integer("seq_number").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .references(() => space.id, { onDelete: "cascade" }),
    listId: text("list_id")
      .references(() => list.id, { onDelete: "cascade" }),
    parentTaskId: text("parent_task_id"),
    // The epic this task belongs to: a top-level task of type `epic` in the same
    // workspace (enforced in lib/services/epic-service.ts, not here). Cleared
    // when the epic row is hard-deleted; a trashed or archived epic keeps it.
    epicId: text("epic_id").references((): AnyPgColumn => task.id, {
      onDelete: "set null",
    }),
    statusId: text("status_id")
      .references(() => listStatus.id),
    title: text("title").notNull(),
    // Card type: task, feature, bug, chore, spike or epic. Text plus CHECK, not
    // a pgEnum, so a type can be added in one migration. Epic is top-level only
    // (enforced in the service, not here).
    type: text("type").$type<TaskType>().notNull().default("task"),
    // The caller's own stable key, unique per list among tasks not in the
    // Trash (partial unique index below). Null = none.
    externalRef: text("external_ref"),
    description: json("description"),
    priority: priorityEnum("priority").notNull().default("NONE"),
    reporterId: text("reporter_id").notNull(),
    // Set when an agent created the task (reporterId then holds its owner).
    // Plain text, no FK.
    reporterAgentId: text("reporter_agent_id"),
    // Calendar days (`YYYY-MM-DD`), not instants: a due date has no time and no
    // timezone. "Overdue" is `dueDateEnd < today` where today comes from the
    // viewer's timezone (`lib/due-date.ts`).
    dueDateStart: date("due_date_start", { mode: "string" }),
    dueDateEnd: date("due_date_end", { mode: "string" }),
    timeEstimate: integer("time_estimate"),
    orderIndex: integer("order_index").notNull().default(0),
    isArchived: boolean("is_archived").notNull().default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    // Trash: null deletedAt = live. Rows are purged permanently from Admin → Deleted Tasks.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by"),
    deletedWithParentId: text("deleted_with_parent_id"),
    isPinnedToList: boolean("is_pinned_to_list").notNull().default(false),
    pinnedToListBy: text("pinned_to_list_by"),
    pinnedToListAt: timestamp("pinned_to_list_at", { withTimezone: true }),
    pinnedToListOrder: integer("pinned_to_list_order"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("task_list_id_idx").on(t.listId),
    index("task_workspace_id_idx").on(t.workspaceId),
    // Lookup by the human-readable task number inside a workspace (MCP tools).
    // Non-unique on purpose: trashed or imported rows must never block a write.
    index("task_workspace_seq_idx").on(t.workspaceId, t.seqNumber),
    index("task_parent_task_id_idx").on(t.parentTaskId),
    index("task_status_id_idx").on(t.statusId),
    index("task_pinned_to_list_idx").on(t.listId, t.isPinnedToList),
    index("task_deleted_at_idx").on(t.workspaceId, t.deletedAt).where(sql`${t.deletedAt} IS NOT NULL`),
    // Lets the session sweep check that no task was reported by a session.
    index("task_reporter_agent_id_idx")
      .on(t.reporterAgentId)
      .where(sql`${t.reporterAgentId} is not null`),
    check(
      "task_type_check",
      sql`${t.type} in ('task','feature','bug','chore','spike','epic')`,
    ),
    // One live task per ref in a list. A trashed task gives its ref back.
    uniqueIndex("task_list_external_ref_unique")
      .on(t.listId, t.externalRef)
      .where(sql`${t.externalRef} is not null and ${t.deletedAt} is null`),
    // Finds an epic's members.
    index("task_epic_id_idx")
      .on(t.epicId)
      .where(sql`${t.epicId} is not null`),
    check(
      "task_epic_not_self",
      sql`${t.epicId} is null or ${t.epicId} <> ${t.id}`,
    ),
  ],
);

// A card template: the body a new card of this type starts with, and what a
// card of this type must hold. One per type in a workspace (space_id null) and
// one per type in a project; the project's wins. Text plus CHECK for the type,
// not a pgEnum. `created_by` is plain text (no FK), safe when orphaned.
export const taskTemplate = pgTable(
  "task_template",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    // Null = the workspace-wide template for the type.
    spaceId: text("space_id").references(() => space.id, {
      onDelete: "cascade",
    }),
    type: text("type").$type<TaskType>().notNull(),
    name: text("name").notNull(),
    // A Tiptap document, like task.description.
    body: json("body"),
    // Heading texts the description must contain.
    requiredSections: text("required_sections")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Fields the card must have: priority, dueDate, assignee, tags or
    // customField:<id>.
    requiredFields: text("required_fields")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // False = the template only pre-fills. True = a create without the
    // required sections and fields is refused.
    enforce: boolean("enforce").notNull().default(false),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "task_template_type_check",
      sql`${t.type} in ('task','feature','bug','chore','spike','epic')`,
    ),
    uniqueIndex("task_template_workspace_type_unique")
      .on(t.workspaceId, t.type)
      .where(sql`${t.spaceId} is null`),
    uniqueIndex("task_template_space_type_unique")
      .on(t.spaceId, t.type)
      .where(sql`${t.spaceId} is not null`),
  ],
);

export const taskAssignee = pgTable("task_assignee", {
  taskId: text("task_id")
    .notNull()
    .references(() => task.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique("task_assignee_pk").on(t.taskId, t.userId)]);

export const taskWatcher = pgTable("task_watcher", {
  taskId: text("task_id")
    .notNull()
    .references(() => task.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique("task_watcher_pk").on(t.taskId, t.userId)]);

export const tag = pgTable("tag", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  color: text("color").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique("tag_workspace_name_unique").on(t.workspaceId, t.name)]);

export const taskTag = pgTable("task_tag", {
  taskId: text("task_id")
    .notNull()
    .references(() => task.id, { onDelete: "cascade" }),
  tagId: text("tag_id")
    .notNull()
    .references(() => tag.id, { onDelete: "cascade" }),
}, (t) => [unique("task_tag_pk").on(t.taskId, t.tagId)]);

export const taskDependency = pgTable("task_dependency", {
  id: text("id").primaryKey(),
  taskId: text("task_id")
    .notNull()
    .references(() => task.id, { onDelete: "cascade" }),
  dependsOnTaskId: text("depends_on_task_id")
    .notNull()
    .references(() => task.id, { onDelete: "cascade" }),
  type: dependencyTypeEnum("type").notNull().default("BLOCKED_BY"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique("task_dependency_unique").on(t.taskId, t.dependsOnTaskId)]);

// Card links that are not blockers: "relates_to" (symmetric, stored once with
// the smaller id first) and "duplicate_of" (directional: `taskId` is the
// duplicate, `targetTaskId` the original). "blocks" and "blocked by" stay in
// `task_dependency`. Text plus CHECK, not a pgEnum.
export const taskLink = pgTable(
  "task_link",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    targetTaskId: text("target_task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    kind: text("kind").$type<TaskLinkKind>().notNull(),
    createdBy: text("created_by").notNull(),
    // Set when an agent made the link (createdBy then holds its owner). Plain
    // text, no FK.
    createdByAgentId: text("created_by_agent_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("task_link_unique").on(t.taskId, t.targetTaskId, t.kind),
    // A task is a duplicate of at most one task.
    uniqueIndex("task_link_one_duplicate_of")
      .on(t.taskId)
      .where(sql`${t.kind} = 'duplicate_of'`),
    index("task_link_target_idx").on(t.targetTaskId),
    check("task_link_kind_check", sql`${t.kind} in ('relates_to','duplicate_of')`),
    check("task_link_not_self", sql`${t.taskId} <> ${t.targetTaskId}`),
    // A related pair is one row: the smaller id first, compared as plain
    // code units (see normalizeRelatedPair in lib/task-links.ts).
    check(
      "task_link_relates_to_ordered",
      sql`${t.kind} <> 'relates_to' or ${t.taskId} COLLATE "C" < ${t.targetTaskId} COLLATE "C"`,
    ),
  ],
);

// Links from a card to a pull request, branch, commit or plain URL. The label
// shown on the card is derived on read, not stored.
export const taskExternalLink = pgTable(
  "task_external_link",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    kind: text("kind").$type<ExternalLinkKind>().notNull(),
    url: text("url").notNull(),
    title: text("title"),
    // Pull requests only: open, draft, merged or closed.
    state: text("state").$type<PrState>(),
    // "github" | "gitlab" for a recognized URL.
    provider: text("provider").$type<"github" | "gitlab">(),
    // The provider's own key for the object (`owner/repo#12`), set from the
    // URL, so a webhook can find a link a person added by hand.
    externalId: text("external_id"),
    createdBy: text("created_by").notNull(),
    // Plain text, no FK (like task_link.created_by_agent_id).
    createdByAgentId: text("created_by_agent_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("task_external_link_task_url_unique").on(t.taskId, t.url),
    // Not unique across tasks: a webhook finds the row by this key, and two
    // tasks may link the same pull request.
    index("task_external_link_external_id_idx").on(t.workspaceId, t.provider, t.externalId),
    // On one task the same object is one link, whatever spelling of its url
    // was typed (the url itself keeps the typed case).
    uniqueIndex("task_external_link_task_external_id_unique")
      .on(t.taskId, t.externalId)
      .where(sql`${t.externalId} is not null`),
    check(
      "task_external_link_kind_check",
      sql`${t.kind} in ('pull_request','branch','commit','url')`,
    ),
    check(
      "task_external_link_state_check",
      sql`${t.state} is null or (${t.kind} = 'pull_request' and ${t.state} in ('open','draft','merged','closed'))`,
    ),
  ],
);

export const taskDescriptionSnapshot = pgTable("task_description_snapshot", {
  id: text("id").primaryKey(),
  taskId: text("task_id")
    .notNull()
    .unique()
    .references(() => task.id, { onDelete: "cascade" }),
  content: json("content").notNull(),
  savedBy: text("saved_by").notNull(),
  savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
});

// NOTE: the old minutes-based `time_log` table was removed. Time tracking now
// lives in `db/schema/time-tracking.ts` (seconds-based `time_entry`, with a
// live-timer concept). Do not re-add a minutes-based log here.
