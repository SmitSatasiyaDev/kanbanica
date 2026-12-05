### Task 1: Schema, migration 0045, actor session identity, author `via`, named-agent filter

**Files:**
- Modify: `db/schema/agent.ts` (columns, indexes, new table `taskAgentAssignee`), `db/schema/collaboration.ts` (`activity_log_agent_status_idx`)
- Generate: `db/migrations/0045_agents_view_and_sessions.sql` + `meta/0045_snapshot.json` + journal entry
- Create: `db/migrations/agents-view-and-sessions-migration.test.ts`
- Modify: `lib/services/actor.ts`, `lib/services/actor.test.ts`
- Modify: `lib/author.ts`, `lib/author.test.ts`
- Create: `lib/agent-limits.ts`, `lib/agent-limits.test.ts`
- Modify: `lib/agents.ts`, `lib/agents.test.ts` (kind filter), `lib/api-token.ts`, `lib/api-token.test.ts` (`tokenName` on the actor)

**Interfaces (Produces):**
- `agent` changes:
  - `workspaceId` drops `.notNull()`.
  - New columns: `kind` text not null default `'agent'` (`'agent' | 'session'`), `parentAgentId` `parent_agent_id` text nullable (no FK), `tokenId` `token_id` text nullable (no FK), `connectionId` `connection_id` text nullable, `label` text nullable, `lastSeenAt` `last_seen_at` timestamptz nullable, `endedAt` `ended_at` timestamptz nullable, `firstWriteAt` `first_write_at` timestamptz nullable.
  - Indexes per Ruling 20.
- `taskAgentAssignee` / `task_agent_assignee`: `id` text PK; `taskId` FK `task.id` cascade; `agentId` FK `agent.id` cascade; `workspaceId` FK `workspace.id` cascade; `assignedByUserId` text not null; `workingSince` timestamptz nullable; `lastSeenAt` timestamptz nullable; `note` text nullable; `createdAt`, `updatedAt`. Indexes per Ruling 20.
- `lib/services/actor.ts`:
  ```ts
  export type ActorSession = { id: string; name: string; label: string | null; parentAgentId: string | null; hasWritten: boolean };
  // Actor gains: session?: ActorSession; tokenName?: string
  export function actorAgentId(actor: Actor): string | undefined;   // session?.id ?? agent?.id
  export function actorDisplayName(actor: Actor): string;           // session: `${session.name} (agent)`, then agent, then person
  export function withActorSource(actor: Actor, meta: Record<string, unknown>): Record<string, unknown>; // agentId = actorAgentId(actor) when set
  ```
- `lib/author.ts`: the `authorDisplay` input accepts optional `agentParentId?: string | null` and `agentParentName?: string | null`. `AuthorDisplay` gains `via: string | null`: for agent rows with a parent id it is `agentParentName ?? "Deleted agent"`, otherwise null.
- `lib/agent-limits.ts`: the Global Constraints constants, plus `isWorkLive(lastSeenAt: Date | null, workingSince: Date | null, now: Date): boolean` and `isSessionIdle(lastSeenAt: Date | null, now: Date): boolean`.
- `lib/agents.ts`: every select, count, update and delete adds `eq(agent.kind, "agent")`. Inserts set `kind: "agent"`. `AgentRow.workspaceId` is now nullable in the type; named-agent code asserts it non-null where it reads it.
- `lib/api-token.ts`: `resolveApiToken` adds `tokenName: apiToken.name` to its existing select (no new query) and puts `tokenName` on the Actor.

- [ ] **Step 1: Write the failing tests.**
  - Migration test (find the journal entry by `tag.endsWith("_agents_view_and_sessions")`):
    - `"creates task_agent_assignee with cascading FKs"`.
    - `"adds the session columns to agent with no new FK"`: SQL has `ADD COLUMN "kind" text DEFAULT 'agent' NOT NULL`, `"connection_id"`, `"first_write_at"`, and no `/agent_parent_agent_id_\w+_fk|agent_token_id_\w+_fk/`.
    - `"makes agent.workspace_id nullable"`.
    - `"rebuilds only the agent name index, as partial on kind"`.
    - `"creates the three session indexes and the activity index"`.
    - `"is otherwise additive"`: exactly one `DROP INDEX`, exactly one `DROP NOT NULL`, no `UPDATE`, `DELETE`, `DROP TABLE` or `DROP COLUMN`.
  - `actor.test.ts`:
    - `"actorAgentId prefers the session"`: session `s1` + agent `ag1` → `"s1"`; personal session → `"s1"`; web → `undefined`.
    - `"actorDisplayName uses the session name"`: `"Claude Code laptop · 3fa2 (agent)"`.
    - `"withActorSource stamps a personal-token session"`: `{ ...meta, source: "mcp", agentId: "s1" }`.
    - `"web meta stays byte-identical"`.
  - `author.test.ts`: `via` with a parent name, with a parent id but no name (`"Deleted agent"`), and without a parent (`null`).
  - `agent-limits.test.ts`: `isWorkLive` at exactly 30 min → true; 30 min + 1 ms → false; `workingSince` null → false. `isSessionIdle` at 8 h → false; 8 h + 1 ms → true.
  - `agents.test.ts`: `"every named-agent query filters kind = agent"` (passthrough `vi.mock("drizzle-orm")` spy: `eq` called with `agent.kind, "agent"` in `loadAgent`, `listAgents`, the cap count and `assertNameFree`); `"createAgent inserts kind agent"`.
  - `api-token.test.ts`: `"the resolved actor carries tokenName and makes no extra query"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run db/migrations/agents-view-and-sessions-migration.test.ts lib/services/actor.test.ts lib/author.test.ts lib/agent-limits.test.ts lib/agents.test.ts lib/api-token.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the schema, then generate.** Run in Docker: `pnpm db:generate --name agents_view_and_sessions`. Expected: `0045_agents_view_and_sessions.sql`, journal idx 45. Read the SQL against Ruling 22.
- [ ] **Step 4: Implement** the remaining interfaces above.
- [ ] **Step 5: Run.** Run in Docker: `pnpm vitest run db/migrations lib && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(agents): schema and migration 0045 for sessions and agent assignees`.

**Acceptance:** the migration applies to a 0.10.0 database, named agents behave as before, and an actor with a session stamps the session everywhere.

---

