import { index, pgTable, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { space } from "./space";
import { workspace } from "./workspace";

// A named, workspace-scoped identity that acts through an API token on behalf of
// an owner. Not a Better Auth user: it never signs in and holds no seat.
// `ownerUserId` is plain text (like `comment.authorId`), so account deletion
// does not need to cascade here. `purgeUser` deletes the owner's agent tokens;
// the agent row stays.
export const agent = pgTable(
  "agent",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    ownerUserId: text("owner_user_id").notNull(),
    name: text("name").notNull(),
    // Storage key (avatars/agents/{agentId}/{uuid}.webp), never a URL.
    image: text("image"),
    // "read" | "write", read live on every request.
    scope: text("scope").notNull().default("write"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("agent_workspace_id_idx").on(t.workspaceId),
    index("agent_owner_user_id_idx").on(t.ownerUserId),
    uniqueIndex("agent_workspace_name_unique").on(
      t.workspaceId,
      sql`lower(${t.name})`
    ),
  ]
);

// Which projects an agent can reach, and how far. Level strings match
// `SpaceLevel` in lib/permissions.ts: "view" | "edit" | "full_access".
export const agentSpaceGrant = pgTable(
  "agent_space_grant",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => space.id, { onDelete: "cascade" }),
    level: text("level").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [unique("agent_space_grant_unique").on(t.agentId, t.spaceId)]
);
