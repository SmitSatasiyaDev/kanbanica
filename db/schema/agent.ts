import { index, pgTable, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { space } from "./space";
import { task } from "./task";
import { workspace } from "./workspace";

// An identity that acts through an API token on behalf of an owner. Not a
// Better Auth user: it never signs in and holds no seat. Two kinds share the
// table, so the four 0.10.0 authorship columns and their readers work for both:
//   kind = 'agent'   a named, workspace-scoped agent managed by admins.
//   kind = 'session' a disposable identity for one MCP connection.
// Every query meaning "named agent" must filter kind = 'agent'.
// `ownerUserId` is plain text (like `comment.authorId`), so account deletion
// does not need to cascade here. `purgeUser` deletes the owner's agent tokens;
// the agent row stays.
export const agent = pgTable(
  "agent",
  {
    id: text("id").primaryKey(),
    // Null only for a session from a personal token that covers every
    // workspace. Named agents always have one.
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "cascade",
    }),
    ownerUserId: text("owner_user_id").notNull(),
    name: text("name").notNull(),
    // Storage key (avatars/agents/{agentId}/{uuid}.webp), never a URL.
    image: text("image"),
    // "read" | "write", read live on every request.
    scope: text("scope").notNull().default("write"),
    // "agent" | "session".
    kind: text("kind").notNull().default("agent"),
    // Sessions only. Plain text, no FK, so deleting the named agent or the
    // token keeps the session's history.
    parentAgentId: text("parent_agent_id"),
    tokenId: text("token_id"),
    // The MCP connection id (a uuid, signed on the wire).
    connectionId: text("connection_id"),
    // What the session is doing right now, shown on the Agents page.
    label: text("label"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    // Set before the first non-read-only tool runs. Only sessions that wrote
    // can be authors or assignees, so only those are kept by the purge.
    firstWriteAt: timestamp("first_write_at", { withTimezone: true }),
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
    uniqueIndex("agent_workspace_name_unique")
      .on(t.workspaceId, sql`lower(${t.name})`)
      .where(sql`${t.kind} = 'agent'`),
    // The route's lookup of a connection's session. Unique among active
    // sessions, so parallel first calls of one connection insert one row.
    uniqueIndex("agent_session_connection_idx")
      .on(t.tokenId, t.connectionId)
      .where(sql`${t.kind} = 'session' and ${t.endedAt} is null`),
    // The idle sweep.
    index("agent_session_idle_idx")
      .on(t.lastSeenAt)
      .where(sql`${t.kind} = 'session' and ${t.endedAt} is null`),
    // The purge of sessions that never wrote.
    index("agent_session_purge_idx")
      .on(t.lastSeenAt)
      .where(sql`${t.kind} = 'session' and ${t.firstWriteAt} is null`),
  ]
);

// Which agent identities are on a task, and whether one is working on it now.
// Assigned = a row exists. Working now = `workingSince` set, `lastSeenAt` within
// WORK_LIVE_MS (lib/agent-limits.ts), the session not ended, the task open.
export const taskAgentAssignee = pgTable(
  "task_agent_assignee",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    agentId: text("agent_id")
      .notNull()
      .references(() => agent.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    assignedByUserId: text("assigned_by_user_id").notNull(),
    workingSince: timestamp("working_since", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    // Plain text, up to WORK_NOTE_MAX_LENGTH characters.
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("task_agent_assignee_task_agent_unique").on(t.taskId, t.agentId),
    index("task_agent_assignee_agent_id_idx").on(t.agentId),
    index("task_agent_assignee_workspace_id_idx").on(t.workspaceId),
    index("task_agent_assignee_workspace_created_idx").on(
      t.workspaceId,
      t.createdAt.desc()
    ),
    index("task_agent_assignee_working_idx")
      .on(t.workspaceId, t.lastSeenAt)
      .where(sql`${t.workingSince} is not null`),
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
