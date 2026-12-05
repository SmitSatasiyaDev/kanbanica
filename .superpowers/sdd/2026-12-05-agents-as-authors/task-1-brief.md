### Task 1: Schema, migration 0044, Actor, author helpers, activity-log lift

**Files:**
- Create: `db/schema/agent.ts`
- Modify: `db/schema/index.ts` (export agent), `db/schema/api-token.ts`, `db/schema/collaboration.ts` (`comment`, `activityLog`), `db/schema/notification.ts` (`notification`), `db/schema/task.ts` (`task`)
- Generate: `db/migrations/0044_agents_as_authors.sql` + `meta/0044_snapshot.json` + journal entry
- Create: `db/migrations/agents-as-authors-migration.test.ts`
- Modify: `lib/services/actor.ts`; Create: `lib/services/actor.test.ts`
- Modify: `lib/activity-log.ts`; Create: `lib/activity-log.test.ts`
- Create: `lib/author.ts`, `lib/author.test.ts`

**Interfaces (Produces):**
- Tables (Drizzle names / SQL names):
  - `agent`: `id` text PK; `workspaceId` `workspace_id` text not null FK `workspace.id` on delete cascade; `ownerUserId` `owner_user_id` text not null (plain text, no FK); `name` text not null; `image` text nullable (storage key); `scope` text not null default `'write'`; `createdAt`, `updatedAt`. Indexes: `agent_workspace_id_idx` (workspace_id), `agent_owner_user_id_idx` (owner_user_id), unique `agent_workspace_name_unique` on (`workspace_id`, `lower(name)`).
  - `agentSpaceGrant` / `agent_space_grant`: `id` text PK; `agentId` `agent_id` text not null FK `agent.id` cascade; `spaceId` `space_id` text not null FK `space.id` cascade; `level` text not null (`view` | `edit` | `full_access`, lowercase, same strings as `SpaceLevel`); `createdAt`, `updatedAt`. Unique `agent_space_grant_unique` (agent_id, space_id).
  - `apiToken.agentId` `agent_id` text nullable FK `agent.id` on delete cascade; index `api_token_agent_id_idx`.
  - `comment.agentId` `agent_id`, `activityLog.agentId` `agent_id`, `notification.actorAgentId` `actor_agent_id`, `task.reporterAgentId` `reporter_agent_id`: text nullable, **no FK, no default**.
- `lib/services/actor.ts`:
  ```ts
  export type ActorAgent = {
    id: string; name: string; image: string | null; workspaceId: string;
    grants: Readonly<Record<string, SpaceLevel>>; // spaceId -> level
  };
  // Actor gains: agent?: ActorAgent   (absent for web and personal tokens)
  export function actorAgentId(actor: Actor): string | undefined;
  export function actorDisplayName(actor: Actor): string; // agent: `${agent.name} (agent)`
  export function withActorSource(actor: Actor, meta: Record<string, unknown>): Record<string, unknown>;
  // web: meta unchanged; mcp: {...meta, source: "mcp"}; agent: {...meta, source: "mcp", agentId}
  ```
  (`import type { SpaceLevel } from "@/lib/permissions"`, type-only.)
- `lib/activity-log.ts`: `export const AGENT_META_KEY = "agentId";` Both writers lift a **string** `meta.agentId` into the `agentId` column and store meta without it. Signatures unchanged.
- `lib/author.ts` (pure, client-safe, no imports from db):
  ```ts
  export type AuthorType = "human" | "agent";
  export const DELETED_AGENT_LABEL = "Deleted agent";
  export const DELETED_USER_LABEL = "Deleted User";
  export type AgentFields = { agentId: string | null; agentName: string | null; agentImage: string | null };
  export function normalizeAgentFields(row: AgentFields): AgentFields;
  // agentId null -> all null; agentId set + name null -> { agentId, agentName: "Deleted agent", agentImage: null }
  export function authorTypeOf(agentId: string | null | undefined): AuthorType;
  export type AuthorDisplay = { type: AuthorType; name: string; image: string | null; onBehalfOf: string | null };
  export function authorDisplay(f: AgentFields & { userName: string | null; userEmail?: string | null; userImage: string | null }): AuthorDisplay;
  // human: name = userName ?? userEmail ?? "Deleted User", image = userImage, onBehalfOf null
  // agent: name = agentName ?? "Deleted agent", image = agentName ? agentImage : null, onBehalfOf = userName ?? "Deleted User"
  export type AuthorFilter = "all" | AuthorType;
  export function matchesAuthorFilter(agentId: string | null | undefined, filter: AuthorFilter): boolean;
  ```

- [ ] **Step 1: Write the failing tests.**
  - `agents-as-authors-migration.test.ts` (style of `api-tokens-mcp-migration.test.ts`, journal entry found by `tag.endsWith("_agents_as_authors")`): `it("is registered in the journal and its SQL file exists")`; `it("creates agent and agent_space_grant with cascading FKs")` (SQL contains `CREATE TABLE "agent"`, `CREATE TABLE "agent_space_grant"`, FK `agent_workspace_id_workspace_id_fk ... ON DELETE cascade`, `agent_space_grant_agent_id_agent_id_fk ... cascade`, `agent_space_grant_space_id_space_id_fk ... cascade`, `CREATE UNIQUE INDEX "agent_workspace_name_unique"` with `lower(`); `it("adds api_token.agent_id with a cascading FK and an index")`; `it("adds plain nullable agent columns with no FK")` (SQL contains `ALTER TABLE "comment" ADD COLUMN "agent_id" text;`, same for `activity_log`, `"notification" ADD COLUMN "actor_agent_id" text;`, `"task" ADD COLUMN "reporter_agent_id" text;`, and does **not** match `/"(comment|activity_log)_agent_id_\w+_fk"/`, `/notification_actor_agent_id_\w+_fk/`, `/task_reporter_agent_id_\w+_fk/`); `it("is additive")` (no `/^\s*(UPDATE|DELETE|DROP)\b/m`); `it("schema columns are nullable")` via `getTableColumns(...)`: `comment.agentId.notNull === false`, etc.
  - `actor.test.ts`: `actorDisplayName` agent -> `"Release Bot (agent)"`, human `{name:null,email:"d@x.io"}` -> `"d@x.io"`; `withActorSource` web -> `toEqual(meta)`, personal mcp -> `{...meta, source: "mcp"}`, agent -> `{...meta, source: "mcp", agentId: "ag1"}`; `actorAgentId` web -> `undefined`, agent -> `"ag1"`.
  - `activity-log.test.ts` (mock `@/lib/db` insert -> `values` spy): `"lifts meta.agentId into the agent_id column and strips it from meta"` (values called with `objectContaining({ agentId: "ag1", meta: { from: "a" } })`); `"leaves rows without agentId unchanged"` (no `agentId` key or `undefined`, meta deep-equal input); `"does not lift a non-string agentId"` (`{ agentId: 5 }` stays in meta, column undefined); same three for `writeActivityLogBulk`; `"still swallows insert errors"`.
  - `author.test.ts`: the five `authorDisplay` cases (human; deleted human -> "Deleted User"; agent with image and owner; deleted agent -> "Deleted agent", image null, onBehalfOf owner; agent with deleted owner -> onBehalfOf "Deleted User"); `normalizeAgentFields` three cases; `matchesAuthorFilter` truth table (all/human/agent x null/"ag1").
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run db/migrations/agents-as-authors-migration.test.ts lib/services/actor.test.ts lib/activity-log.test.ts lib/author.test.ts`. Expected: FAIL (missing files/exports).
- [ ] **Step 3: Implement the schema**, then generate. Run in Docker: `pnpm db:generate --name agents_as_authors`. Expected: new `0044_agents_as_authors.sql`, snapshot, journal idx 44. Inspect the SQL: only CREATE TABLE / ALTER TABLE ADD COLUMN / ADD CONSTRAINT / CREATE INDEX.
- [ ] **Step 4: Implement** `actor.ts`, `activity-log.ts`, `author.ts` to the interfaces above.
- [ ] **Step 5: Run the tests and the full suite.** Run in Docker: `pnpm vitest run db/migrations lib/services/actor.test.ts lib/activity-log.test.ts lib/author.test.ts && pnpm typecheck && pnpm test`. Expected: all PASS (existing tests unchanged).
- [ ] **Step 6: Commit** `feat(agents): schema, migration 0044 and agent-aware actor`.

**Acceptance:** migration is additive; web/personal-token actors produce byte-identical activity meta to before; `pnpm test` green.

---

