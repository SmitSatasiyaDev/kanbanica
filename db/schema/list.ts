import { sql } from "drizzle-orm";
import { pgEnum, pgTable, text, timestamp, integer, boolean, index, check } from "drizzle-orm/pg-core";
import type { StatusRole } from "@/lib/status-templates";
import { space } from "./space";

export const statusTypeEnum = pgEnum("status_type", ["OPEN", "ACTIVE", "CLOSED"]);

// Independent of `statusTypeEnum` above — `type` drives Board/List column
// grouping, `dashboardCategory` drives Workspace Overview analytics only.
// Kept separate so custom statuses/workflows never change Board/List behavior.
export const dashboardCategoryEnum = pgEnum("dashboard_category", [
  "OPEN",
  "WORKING",
  "REVIEW",
  "COMPLETED",
]);

export const list = pgTable(
  "list",
  {
    id: text("id").primaryKey(),
    spaceId: text("space_id")
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    folderId: text("folder_id"),
    name: text("name").notNull(),
    description: text("description"),
    color: text("color"),
    orderIndex: integer("order_index").notNull().default(0),
    isArchived: boolean("is_archived").notNull().default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("list_space_id_idx").on(t.spaceId)],
);

export const listStatus = pgTable(
  "list_status",
  {
    id: text("id").primaryKey(),
    listId: text("list_id")
      .notNull()
      .references(() => list.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull(),
    type: statusTypeEnum("type").notNull(),
    dashboardCategory: dashboardCategoryEnum("dashboard_category")
      .notNull()
      .default("OPEN"),
    orderIndex: integer("order_index").notNull().default(0),
    // What the status means, apart from its name (see lib/status-templates.ts).
    // Null = none. Text plus CHECK, not a pgEnum: a role can be added in a
    // later migration. A role must fit the status type.
    role: text("role").$type<StatusRole>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("list_status_list_id_idx").on(t.listId),
    check(
      "list_status_role_check",
      sql`${t.role} is null or ${t.role} in ('backlog','todo','on_hold','in_progress','in_review','waiting_on_owner','blocked','done','cancelled')`,
    ),
    check(
      "list_status_role_type_check",
      sql`${t.role} is null or (${t.role} in ('backlog','todo','on_hold') and ${t.type} = 'OPEN') or (${t.role} in ('in_progress','in_review','waiting_on_owner','blocked') and ${t.type} = 'ACTIVE') or (${t.role} in ('done','cancelled') and ${t.type} = 'CLOSED')`,
    ),
  ],
);
