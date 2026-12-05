# Agents as Authors (card #57) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use anthology-superpowers:subagent-driven-development (recommended) or anthology-superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Workspace admins create named agents, each with its own MCP token, avatar, project grants and an "Agent" badge, so everything an agent does (comments, created tasks, status changes, edits, assignments, notifications, API output) shows the agent "for <owner>" instead of the token owner's name. Ships as 0.10.0.

**Architecture:** An agent is a row in a new `agent` table, not a Better Auth user, so it has no seat, no session and no login. Its token is an ordinary `api_token` row with a new `agent_id`, so hashing, the one-time reveal, expiry, the live ban check and the MCP route all stay. The token resolves to the usual `Actor` (`userId` = the owner the agent acts for) plus `actor.agent` (id, name, image, workspace, grants). Every permission check in `lib/services` goes through actor-aware wrappers that cap the owner's live level by the agent's per-project grant. Every authored row keeps the owner in its existing user column and adds a nullable `agent_id`, so old readers degrade to the owner's name and agent-aware readers show the agent.

**Tech Stack:** Next.js 16 App Router, TypeScript, Drizzle ORM + PostgreSQL, Vitest (node env), `@modelcontextprotocol/sdk` 1.x, daisyUI tokens + `components/ui/` primitives, `@phosphor-icons/react`.

**Spec:** card #57 (lead's brief, summarized below) + `CLAUDE.md`, `docs/mcp.md`, `docs/permission-model.md`, `docs/releasing.md`.

Card #57 asks for:
1. Named agents per workspace, each with its own MCP token, an avatar and an "agent" badge. No seat in the member limits and no web login.
2. Authorship and the activity log show the agent ("on behalf of <user>" where useful): comments, created tasks, status changes, edits, assignments.
3. The UI tells agent comments from human ones, with a filter in the task activity feed.
4. Assignments and mentions made by an agent notify people as usual, showing the agent as the actor.
5. Admin-set, project-scoped permissions per agent token, revocable.
6. The API (MCP outputs and REST payloads that carry authors) marks author type: human or agent.

---

## Design decisions

Each: **Ruling**, why, cost if wrong.

1. **Data model: separate `agent` table + nullable `agent_id` columns, not Better Auth users with a flag.** A flagged user would have to be excluded from seat counts (`getWorkspaceMemberUsage`), member lists, mention and assignee pickers, every Better Auth sign-in path (password, magic link, sign-in code, Google, invite gate), Orbit user admin and `purgeUser`. That is every member query in the app. A separate table is additive: `comment.author_id` / `activity_log.user_id` / `notification.actor_id` are plain text with no FK, so they keep the owner and a new nullable column adds the agent. *Cost if wrong:* if agents must later be assignees or channel members, they need their own join columns or a move to users (data migration of agent ids).

2. **Author type is derived, not stored: `agent_id IS NOT NULL` means "agent".** One source of truth, nothing to keep in sync. *Cost:* none; a stored `author_type` can be added later from the same column.

3. **Existing author columns keep the owner's user id.** `comment.author_id`, `activity_log.user_id`, `notification.actor_id`, `task.reporter_id` = owner. Every join, the "edit/delete own comment" rule, the self-notification filter and account deletion keep working unchanged. Consequence: the owner may edit or delete their agent's comments (they are its author of record). *Cost if wrong:* one extra `agentId` check in `editComment`/`deleteComment`.

4. **No FK on the four new `agent_id` columns; deleting an agent is a hard delete.** Rows then show "Deleted agent" (same pattern as "Deleted User"). Grants and tokens are removed by FK cascade from `agent`. *Cost:* none beyond the fallback label.

5. **Only workspace OWNER/ADMIN create and manage agents, in Workspace Settings -> Agents** (`/[workspaceId]/settings/agents`). The page and nav item exist only while `isMcpEnabled()` is true. Members keep their personal tokens on the existing "API tokens & MCP" page, which gets one hint line pointing admins to Agents. Why: card item 5 says admin-set; Workspace Settings is already admin-only and per workspace; the personal page is per user and cross-workspace. *Cost if wrong:* members wanting their own agents get a member path on the same `lib/agents.ts` (owner = self), no migration.

6. **Owner ("on behalf of") = the admin who created the agent or last issued its token.** "Regenerate token" by another admin makes that admin the owner (the dialog says so). This is the recovery path when the owner leaves. *Cost:* ownership moves on regenerate; history rows keep the old owner id.

7. **Effective access = min(owner's live level, agent grant); no grant = invisible ("not found").** Grant levels are `view` / `edit` / `full_access` (the `SpaceLevel` ladder). Owner checks stay live and include the existing MCP rules (ACTIVE non-guest member, not banned, ACTIVE workspace). Grants are loaded once per request in `resolveApiToken` into `actor.agent.grants`, so services do no extra grant query and web actors run exactly the queries they run today (the `test/authz-mock.ts` select queue depends on this). An empty grant set is allowed: the agent sees nothing. A grant on a project the owner can't see gives nothing. *Cost:* a grant edit applies on the agent's next request, not mid-request.

8. **Cut-off events.** Owner removed from the workspace: `removeMember` revokes that user's agent tokens for the workspace in the same transaction, so a rejoin does not revive them. Owner demoted to GUEST or banned: live checks. Owner account deleted: `purgeUser` already deletes every `api_token` row with `user_id` = owner, which includes agent tokens. Project deleted: grant cascades. Agent token revoked or expired, agent deleted, MCP switched off: token refused. *Cost:* none.

9. **What agents can't do.** Create projects (workspace-level, not project-scoped): `"Agents can't create projects."`. Read or mark the owner's notifications: `list_notifications` and `mark_notifications_read` return `"Agents have no inbox."`. Be assigned or mentioned (they are not members; `list_members` is unchanged). `assign_task` without `userId` assigns the owner. *Cost:* small tool changes if wanted later.

10. **Notifications: `actor_id` = owner, new `actor_agent_id` = agent; titles use `actorDisplayName(actor)` = `"<Agent name> (agent)"`.** Email, push and the SSE toast then name the agent with no template change. The owner is not notified of their own agent's actions (the existing self filter on `actorId`). *Cost if wrong:* a flag to skip the self filter for agent actors.

11. **Scope and tokens.** `agent.scope` (`read`/`write`) is read live; `api_token.scope` on agent tokens is informational. One active token per agent; issuing a new one revokes the old in the same transaction. Expiry presets 30 / 90 / 365 days / never (default 90). Max 25 agents per workspace. Name 1-60 chars after trim, unique per workspace ignoring case. Agent tokens never appear on, count toward or can be revoked from the personal token page. *Cost:* constants only.

12. **Avatar: optional, same pipeline as user avatars** (Sharp 256x256 WebP q85, 2 MB raw, JPEG/PNG/WebP/GIF), key `avatars/agents/{agentId}/{uuid}.webp`, so `canReadStoredFile`'s `avatars` rule applies unchanged. Fallback is initials via `UserAvatar`. *Cost:* none.

13. **What gets the agent stamp:** comments (`comment.agent_id`), every activity row written through `withActorSource` (task created, subtask, title/priority/description/date edits, status, assignments, attachments, comments), notifications, created tasks (`task.reporter_agent_id`). **Not stamped:** `task_description_snapshot.saved_by`, `space.created_by`, `list.created_by`, `task_attachment.uploaded_by` (none is shown in the UI). *Cost:* one nullable column each if ever shown.

14. **The activity row's agent id rides in meta.** `withActorSource(actor, meta)` adds `agentId` for agent actors; `writeActivityLog` / `writeActivityLogBulk` lift a string `meta.agentId` into `activity_log.agent_id` and strip it from the stored meta. No service call site and no existing test assertion changes. *Cost:* a non-web `writeActivityLog` call that skips `withActorSource` loses the stamp; Task 4 audits every call.

15. **Feed filter:** the task activity feed gets an "All activity / People / Agents" `Select`, shown only when the loaded feed holds at least one agent item (a control with nothing to act on is confusing). It filters top-level items (comments and activity rows); replies stay under their parent. Space Activity, Workspace Overview, Reporter and the Inbox get the badge, no filter. *Cost:* filter elsewhere later reuses `matchesAuthorFilter`.

16. **API author shape.** MCP `get_task` comment `author`: human `{ type: "human", id, name }`; agent `{ type: "agent", id: <agentId>, name, onBehalfOf: { id: <ownerUserId>, name } }`. `/api/me/notifications` items gain `actorType`, `actorAgentId`, `actorAgentName`, `actorAgentImage`. Server-action payloads (comments, task activity, space activity, overview, task detail) gain `agentId`, `agentName`, `agentImage` (and `reporterAgent`). A deleted agent's name is `"Deleted agent"`. *Cost:* `author.id` now means the agent id for agent comments; documented in `docs/mcp.md`.

17. **Rate limits unchanged.** An agent has its own `mcp:token:<tokenId>` limit and shares its owner's `mcp:user`, `mcp:write` and `mcp:create` budgets. *Cost:* switch those keys to the agent id if one agent starves its owner.

18. **Migration `0044_agents_as_authors`, additive only, no backfill** (existing rows are human). *Cost:* none.

19. **Base branch.** Branch `feat/agents-as-authors` from `main` after 0.9.0 (MCP projects, lists, statuses; no migration) has merged. Until then branch from the tip of the 0.9.0 work and rebase. If another migration lands on `main` first, delete the generated SQL/snapshot/journal entry, rebase, rerun `pnpm db:generate --name agents_as_authors`; the migration test finds its file by the `_agents_as_authors` suffix.

## Global Constraints

- Follow `CLAUDE.md` on the base branch. Task, comment and attachment logic stays in `lib/services/*` with an `Actor`; actions and MCP tools only call it. Location always comes from the resource's own row.
- **Web actors run exactly the DB queries they run today.** Every new check short-circuits on `!actor.agent` before any query. The existing `app/actions/*-scope.test.ts` and `lib/services/*.test.ts` must pass unchanged.
- No call in `lib/services` or `lib/mcp` passes `actor.userId` as the first argument of a `lib/permissions` access function (`requireViewAccess`, `requireEditAccess`, `requireFullAccess`, `checkSpaceAccess`, `canAccessSpace`, `getSpacePermission`, `getAccessibleSpaceIds`). Checks on *other* users (assignee and mention validation) keep the user id.
- IDs via `crypto.randomUUID()`; every new table has `created_at` / `updated_at` (`timestamptz`, not null, default now), `updated_at` set by hand on each write.
- Every mutation calls `refreshWorkspace(workspaceId, paths?)` after its write.
- MCP error text reaching the model comes only from `SAFE_ERRORS` or fixed strings in `lib/mcp/server.ts`.
- Exact copy: `"Agent"` (badge), `"for <owner name>"` (on-behalf-of line), `"Deleted agent"`, `"Deleted User"`, `"Agents can't create projects."`, `"Agents have no inbox."`, `"<name> (agent)"` (notification actor name).
- UI: only `components/ui/` primitives (Dialog, Select, Table, DropdownMenu, Input, Badge, Tooltip, Button), daisyUI tokens (`text-base-content/60` muted, `bg-elevated` surfaces), `rounded-xl` surfaces, `rounded-md` controls; no `window.confirm`; delete uses the standard confirmation Dialog; copy says "project", never "space". `pnpm lint:tokens` must pass.
- US English in code, comments, docs and UI copy.
- Never log, audit or return a token after its one-time reveal; audit metadata never holds a token or hash.
- Tests, typecheck, lint and build run in Docker, mounting only the worktree root, from that root:
  `docker run --rm -v "$PWD":/w -v kanbanica_node_modules:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && <CMD>'`
  "Run in Docker: `<CMD>`" below means that command. For `pnpm build` add `-e DATABASE_URL=postgresql://build:build@localhost:5432/build -e APP_SECRET=build-time-placeholder-value-000000000000 -e NEXT_TELEMETRY_DISABLED=1` before the image name. `pnpm db:generate` needs no database.
- `pnpm lint` is advisory; for touched files `pnpm exec biome check <files>` must report no new findings.
- Commits end with the attribution line from the session's system reminder. PR targets `main`.

## Review Focus

1. **Grant on a project the owner can't see** (owner is a MEMBER, project is private, no `space_member` row). Expected: the agent gets "not found", never a read. Test: Task 3, `actor-access.test.ts` "agent grant on a project the owner can't see is not_found".
2. **Owner removed, then re-invited.** Expected: the agent stays cut off until an admin issues a new token. Test: Task 2, `workspace-remove-member.test.ts` "revokes the removed user's agent tokens for this workspace".
3. **Owner demoted to GUEST while the agent holds `full_access` grants.** Expected: every tool answers not found. Test: Task 3, `task-context.test.ts` "agent whose owner is a GUEST resolves to null" and `actor-access.test.ts` via `authorizeWithGate`.
4. **Agent deleted after it wrote comments and activity.** Expected: rows show "Deleted agent" with the owner as "for", never crash and never show the owner as the author. Tests: Task 1 `author.test.ts` "deleted agent", Task 4 `comment-service.test.ts` "maps a missing agent to Deleted agent", Task 5 `task-activity-agent.test.ts`.
5. **Agent tokens on the personal token page.** Expected: not listed, not counted toward the 20-token cap, not revocable from there. Test: Task 2, `api-token.test.ts` "personal token functions exclude agent tokens".

---

## Order and parallelism

| Task | Title | Depends on | Runs in parallel with | UI |
|------|-------|------------|-----------------------|----|
| 1 | Schema, migration 0044, Actor, author helpers, activity-log lift | base branch | none (first) | |
| 2 | Agent management + agent tokens (lib, actions, avatar route, removeMember) | 1 | 3, 5 | |
| 3 | Access cap in services + MCP agent rules | 1 | 2, 5 | |
| 4 | Authorship writes and reads in services + MCP author output | 3 (same files) | 2, 5 | |
| 5 | Read models in app/ (activity, inbox API, overview) + duplicates | 1 | 2, 3, 4 | |
| 6 | Agents settings page | 2 | 7, 8 | UI |
| 7 | Author display: badge, feed filter, inbox, reporter | 4, 5 | 6, 8 | UI |
| 8 | Docs + CLAUDE.md block | 2, 3, 4, 5 | 6, 7 | |
| 9 | Release 0.10.0 | all | none (last) | |

File sets: Task 2 = `lib/agents.ts`, `lib/api-token.ts`, `app/actions/agent.ts`, `app/actions/workspace.ts`, avatar route. Task 3 and Task 4 both edit `task-service.ts`, `comment-service.ts`, `attachment-service.ts`, `lib/mcp/server.ts`, so they run in order. Task 5 = `app/actions/task.ts`, `list.ts`, `space-activity.ts`, `workspace-overview.ts`, `app/api/me/notifications/route.ts`. Task 6 = settings page, nav, `components/workspace/agent*`, `components/profile/*token*`. Task 7 = `components/common/agent-badge.tsx`, `author-name.tsx`, feed, inbox, activity feeds, task detail panel. One PR, `feat/agents-as-authors`.

---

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

### Task 2: Agent management + agent tokens

**Files:**
- Create: `lib/agents.ts`, `lib/agents.test.ts`
- Modify: `lib/api-token.ts`, `lib/api-token.test.ts`
- Create: `app/actions/agent.ts`, `app/actions/agent.test.ts`
- Create: `app/api/workspaces/[workspaceId]/agents/[agentId]/avatar/route.ts`, `.../avatar/route.test.ts`
- Modify: `app/actions/workspace.ts` (`removeMember`), `app/actions/workspace-remove-member.test.ts`

**Interfaces:**
- Consumes: Task 1 tables; `ActorAgent`; `generateToken`, `hashToken`, `TOKEN_PREFIX`, `TokenScope`, `TokenExpiryDays`, `tokenEligibleWorkspaces` from `lib/api-token.ts`.
- Produces (`lib/agents.ts`, server-only):
  ```ts
  export const MAX_AGENTS_PER_WORKSPACE = 25;
  export const AGENT_NAME_MAX_LENGTH = 60;
  export const AGENT_GRANT_LEVELS = ["view", "edit", "full_access"] as const;
  export type AgentGrant = { spaceId: string; level: SpaceLevel };
  export type AgentErrorCode = "NOT_FOUND" | "NAME_TAKEN" | "LIMIT_REACHED" | "INVALID_GRANT" | "OWNER_NOT_ELIGIBLE";
  export class AgentError extends Error { readonly code: AgentErrorCode }
  export interface AgentSummary {
    id: string; name: string; image: string | null; scope: TokenScope;
    ownerUserId: string; ownerName: string | null; grants: AgentGrant[];
    token: { id: string; tokenPrefix: string; expiresAt: Date | null; lastUsedAt: Date | null; createdAt: Date } | null; // active (not revoked) token, expired included
    createdAt: Date;
  }
  export function listAgents(workspaceId: string): Promise<AgentSummary[]>; // name order
  export function createAgent(i: { workspaceId: string; ownerUserId: string; name: string; scope: TokenScope; grants: AgentGrant[]; expiresInDays: TokenExpiryDays }): Promise<{ agentId: string; token: string; tokenPrefix: string }>;
  export function updateAgent(i: { workspaceId: string; agentId: string; name?: string; scope?: TokenScope; grants?: AgentGrant[] }): Promise<void>; // grants replace the whole set
  export function issueAgentToken(i: { workspaceId: string; agentId: string; ownerUserId: string; expiresInDays: TokenExpiryDays }): Promise<{ token: string; tokenPrefix: string }>;
  export function revokeAgentToken(workspaceId: string, agentId: string): Promise<void>;
  export function getAgentImage(workspaceId: string, agentId: string): Promise<string | null>; // throws NOT_FOUND
  export function setAgentImage(workspaceId: string, agentId: string, key: string | null): Promise<void>;
  export function deleteAgent(workspaceId: string, agentId: string): Promise<void>;
  ```
  Rules: every function first loads the agent by `id AND workspace_id` (else `NOT_FOUND`). Name is trimmed; uniqueness checked case-insensitively in the workspace (excluding itself on update), and a Postgres `23505` on `agent_workspace_name_unique` also maps to `NAME_TAKEN`. Grants: no duplicate `spaceId`; one `select space.id where workspace_id = ? and id in (...)` must return every id, else `INVALID_GRANT`. Owner must be in `tokenEligibleWorkspaces(ownerUserId)` for this workspace (`create`, `issue`), else `OWNER_NOT_ELIGIBLE`. `createAgent`: count check (`LIMIT_REACHED` at 25), then one transaction: insert agent, grants, token row (`userId` = owner, `agentId`, `workspaceId` = agent workspace, `scope` = agent scope, `name` = agent name, hash only). `issueAgentToken`: one transaction: set `revokedAt`/`updatedAt` on the agent's non-revoked tokens, insert the new token, set `agent.ownerUserId` + `updatedAt`. `updateAgent` never touches tokens; grants = delete all + insert. `deleteAgent` = delete the agent row (FK cascade removes grants and tokens).
- Produces (`lib/api-token.ts` changes):
  - `resolveApiToken` adds `agentId: apiToken.agentId`, `agentName: agent.name`, `agentImage: agent.image`, `agentWorkspaceId: agent.workspaceId`, `agentScope: agent.scope` via `.leftJoin(agent, eq(apiToken.agentId, agent.id))` on the existing select. After the revoked/expired/ban checks: when `agentId` is set and `agentName` is null -> `null`; when set, one select of `agentSpaceGrant` (`spaceId`, `level`) builds `grants`; the Actor gets `scope` from `agentScope`, `workspaceId` = `agentWorkspaceId`, `agent: { id, name, image, workspaceId, grants }`. Personal tokens: no extra query, Actor unchanged.
  - `createApiToken` active count, `listApiTokens` and `revokeApiToken` add `isNull(apiToken.agentId)`.
- Produces (`app/actions/agent.ts`, `"use server"`, every export async):
  ```ts
  listWorkspaceAgents(workspaceId: string): Promise<{ agents: AgentSummary[] } | { error: string }>
  createWorkspaceAgent(input: unknown): Promise<{ agentId: string; token: string; prefix: string } | { error: string }>
  updateWorkspaceAgent(input: unknown): Promise<{ ok: true } | { error: string }>
  regenerateAgentToken(input: unknown): Promise<{ token: string; prefix: string } | { error: string }>
  revokeWorkspaceAgentToken(input: unknown): Promise<{ ok: true } | { error: string }>
  deleteWorkspaceAgent(input: unknown): Promise<{ ok: true } | { error: string }>
  ```
  Order in each: session (`"Unauthorized"`) -> `isMcpEnabled()` (`"API access is turned off for this platform."`) -> zod -> `getWorkspaceMembership(session.user.id, workspaceId)` role OWNER/ADMIN (`"Only workspace Owners and Admins can manage agents."`) -> lib call -> `audit({...})` -> `refreshWorkspace(workspaceId, [\`/${workspaceId}/settings/agents\`])`. Zod: `workspaceId`/`agentId` `z.string().min(1).max(100)`, `name` `z.string().trim().min(1).max(60)`, `scope` `z.enum(["read","write"])`, `grants` `z.array(z.object({ spaceId: z.string().min(1).max(100), level: z.enum(AGENT_GRANT_LEVELS) })).max(500)`, `expiresInDays` `z.union([z.literal(30), z.literal(90), z.literal(365)]).nullable()`. Create and regenerate pass `ownerUserId: session.user.id`. Delete: `getAgentImage`, then `storage.delete(image)` in try/catch (non-fatal), then `deleteAgent`. Audit actions `agent.created`, `agent.updated`, `agent.token_issued`, `agent.token_revoked`, `agent.deleted`, `entityType: "agent"`, metadata `{ workspaceId, name, scope, grantCount }` (never token or hash). Messages: invalid `"Please check the agent details and try again."`; `NOT_FOUND` `"Agent not found."`; `NAME_TAKEN` `"An agent with this name already exists in this workspace."`; `LIMIT_REACHED` `"This workspace already has 25 agents. Delete one first."`; `INVALID_GRANT` `"Pick projects from this workspace."`; `OWNER_NOT_ELIGIBLE` `"You need to be an active member of this workspace, not a guest."`; other errors `"Something went wrong. Please try again."` (logged).
- Produces (avatar route): `POST` (form field `image`) and `DELETE`. Order: session (401 `{error:"Unauthorized"}`) -> `isMcpEnabled()` (404 `{error:"Not found"}`) -> OWNER/ADMIN of `workspaceId` (403 `{error:"Forbidden"}`) -> `getAgentImage` (`NOT_FOUND` -> 404) -> `rateLimit(\`agent-avatar:${userId}\`, 20, 60_000)` (429 + `Retry-After`) -> type/size checks with the same messages as `app/api/user/avatar/route.ts` -> delete old key (non-fatal) -> Sharp resize -> `storage.upload("avatars/agents/{agentId}/{randomUUID()}.webp", ...)` -> `setAgentImage` -> `refreshWorkspace` -> `{ image: key }`. DELETE: delete stored file (non-fatal), `setAgentImage(..., null)`, `{ image: null }`.
- Produces (`removeMember`): inside the existing transaction, after the channel-member delete: `tx.update(apiToken).set({ revokedAt: now, updatedAt: now }).where(and(eq(apiToken.userId, removedUserId), eq(apiToken.workspaceId, data.workspaceId), isNotNull(apiToken.agentId), isNull(apiToken.revokedAt)))`.

- [ ] **Step 1: Write the failing tests.**
  - `lib/agents.test.ts` (db mock in the `lib/api-token.test.ts` chain style; `tokenEligibleWorkspaces` mocked): `"createAgent stores only the token hash and returns the plain token once"` (inserted token row has `tokenHash === sha256(token)`, `agentId`, `userId: "owner1"`, `workspaceId: "ws-1"`, no plain token field); `"refuses the 26th agent"` (`LIMIT_REACHED`); `"refuses a name that differs only in case"` (`NAME_TAKEN`); `"maps a unique violation on the name index to NAME_TAKEN"`; `"refuses a grant for a project in another workspace"` and `"refuses duplicate project grants"` (`INVALID_GRANT`); `"refuses an owner who is a guest in the workspace"` (`OWNER_NOT_ELIGIBLE`); `"issueAgentToken revokes the active token and makes the issuer the owner"`; `"updateAgent replaces grants and leaves tokens alone"`; `"every function answers NOT_FOUND for an agent of another workspace"`; `"allows an empty grant set"`.
  - `lib/api-token.test.ts` additions: `"resolves an agent token to an Actor carrying the agent and its grants"` (`toEqual({ userId: "owner1", ..., source: "mcp", workspaceId: "ws-1", scope: "write", agent: { id: "ag1", name: "Release Bot", image: null, workspaceId: "ws-1", grants: { "s1": "edit" } } })`); `"reads the agent scope live"` (agent `read`, token row `write` -> `scope: "read"`); `"rejects an agent token whose agent row is gone"`; `"rejects an agent token whose owner is banned"`; `"personal token functions exclude agent tokens"` (passthrough `vi.mock("drizzle-orm")` spy as in `lib/services/status-service.test.ts`; `isNull` called with `apiToken.agentId` in `createApiToken`, `listApiTokens`, `revokeApiToken`); `"personal tokens make no grant query"` (select called once).
  - `app/actions/agent.test.ts` (style of `app/actions/api-token.test.ts`): MEMBER -> owner/admin message, lib not called; MCP off -> disabled message; invalid input -> invalid message; create passes `ownerUserId: "u1"` and returns `{ agentId, token, prefix }`; audit `agent.created` metadata has no key containing `token` or `hash`; each `AgentError` code -> its message; `refreshWorkspace` called with `["/ws-1/settings/agents"]`; delete calls `storage.delete` before `deleteAgent` and still deletes when storage throws.
  - avatar `route.test.ts`: 401 without session; 404 when MCP off; 403 for MEMBER; 404 for an agent of another workspace; stored key matches `/^avatars\/agents\/ag1\/[0-9a-f-]{36}\.webp$/`.
  - `workspace-remove-member.test.ts`: `"revokes the removed user's agent tokens for this workspace in the same transaction"` (a recorded update on `apiToken` with `revokedAt` set, inside the transaction).
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/agents.test.ts lib/api-token.test.ts app/actions/agent.test.ts "app/api/workspaces" app/actions/workspace-remove-member.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `lib/agents.ts`, the `lib/api-token.ts` changes, `app/actions/agent.ts`, the avatar route and the `removeMember` update to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: the Step 2 command, then `pnpm vitest run lib/use-server-boundary.test.ts && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agent management, agent tokens and avatars`.

**Acceptance:** an admin can create, edit, re-issue, revoke and delete an agent through the actions; agent tokens resolve to an agent Actor; personal-token behavior is unchanged; removing the owner revokes their agent tokens.

---

### Task 3: Access cap in services + MCP agent rules

**Files:**
- Create: `lib/services/actor-access.ts`, `lib/services/actor-access.test.ts`
- Modify: `lib/services/workspace-gate.ts`, `lib/services/task-context.ts`, `lib/services/task-service.ts` (permission calls only), `lib/services/comment-service.ts` (`requireSpaceAccess` and its callers), `lib/services/attachment-service.ts` (permission calls), `lib/services/project-service.ts`, `lib/services/notification-service.ts`, `lib/services/project-create-service.ts`, `lib/mcp/server.ts`
- Tests: `lib/services/task-context.test.ts`, `lib/services/project-create-service.test.ts`, `lib/services/task-service-write.test.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: `Actor.agent` (Task 1). Grants are present on agent actors from Task 2; tests build actors by hand.
- Produces (`lib/services/actor-access.ts`):
  ```ts
  export function agentMaySee(actor: Actor, spaceId: string): boolean;               // true for non-agents
  export function capByAgent(actor: Actor, spaceId: string, level: SpaceLevel | null): SpaceLevel | null; // min(level, grant); null without a grant
  export function actorSpacePermission(actor: Actor, workspaceId: string, spaceId: string): Promise<SpaceLevel | null>;
  export function actorCanAccessSpace(actor: Actor, workspaceId: string, spaceId: string): Promise<boolean>;
  export function actorAccessibleSpaceIds(actor: Actor, workspaceId: string, archivedOnly?: boolean): Promise<string[]>; // owner's ids ∩ grant keys
  export function actorCheckSpaceAccess(actor: Actor, workspaceId: string, spaceId: string, minLevel: SpaceLevel): Promise<SpaceAccess>; // owner "ok" + grant below minLevel -> "forbidden"
  export function actorRequireViewAccess(actor: Actor, workspaceId: string, spaceId: string): Promise<{ error: string } | null>;
  export function actorRequireEditAccess(actor: Actor, workspaceId: string, spaceId: string): Promise<{ error: string } | null>; // { error: "Forbidden" } like lib/permissions
  ```
  Non-agent actors: each async wrapper calls its `@/lib/permissions` counterpart exactly once with `actor.userId` and returns the result unchanged. Agent actors: `!agentMaySee` returns `null` / `false` / `"not_found"` / `{ error: "Forbidden" }` with no call; otherwise call the owner function, then cap.
- Produces (call sites): every permission call in `lib/services/*.ts` that passes `actor.userId` is replaced by the matching `actor*` wrapper (today: `task-service.ts` in `listMyTasks`, `searchTasks`, `loadTaskDetail`, `getTask`, `setTaskStatus`, `assignTask`, `createTask`, `createSubtask`, `updateTask`, the attachment read path; `comment-service.ts` `requireSpaceAccess(actor, ...)`; `attachment-service.ts` upload rule and `readAttachment`; `project-service.ts` four `getAccessibleSpaceIds`; `notification-service.ts` one). The assignee check `canAccessSpace(r.userId, ...)` stays.
- `resolveTaskContext(taskId, actor)`: after the existing MCP membership check, `if (actor && !agentMaySee(actor, spaceId)) return null;` (pure, no query).
- `authorizeWithGate`: uses `actorCheckSpaceAccess` instead of `checkSpaceAccess(actor.userId, ...)`.
- `project-create-service.ts`: `export const AGENT_PROJECT_ERROR = "Agents can't create projects.";` `createProject` returns it right after the read-only check when `actor.agent` is set, before any query.
- `lib/mcp/server.ts`: `const AGENT_NO_INBOX_ERROR = "Agents have no inbox.";` `list_notifications` and `mark_notifications_read` return `errorResult(AGENT_NO_INBOX_ERROR)` when `actor.agent` is set, before the service call. `SAFE_ERRORS` gains `[AGENT_PROJECT_ERROR, AGENT_PROJECT_ERROR]`. The per-call log line adds `agent=${actor.agent?.id ?? "-"}` after `token=`.

- [ ] **Step 1: Write the failing tests.**
  - `actor-access.test.ts` (`vi.mock("@/lib/permissions")` with `vi.fn`s): `"web actor: each wrapper calls lib/permissions once with the user id and returns its result"`; `"agent without a grant: not_found / false / null / Forbidden, and lib/permissions is not called"`; `"view grant caps an Admin owner: view ok, edit forbidden"`; `"full_access grant never exceeds an edit owner"` (`actorSpacePermission` -> `"edit"`); `"agent grant on a project the owner can't see is not_found"` (owner `canAccessSpace` false, `getSpacePermission` null); `"public project, owner without a row: view ok, edit forbidden even with an edit grant"`; `"accessible ids are the owner's ids that have a grant"` (owner `[s1,s2,s3]`, grants `{s2,s4}` -> `[s2]`).
  - `task-context.test.ts`: `"agent without a grant on the task's project resolves to null"`; `"agent with a grant resolves"`; `"agent whose owner is a GUEST resolves to null"`.
  - `project-create-service.test.ts`: `"createProject refuses an agent before any query"` (`AGENT_PROJECT_ERROR`, `db.select` not called); `"createList by an agent with an edit grant is refused; with full_access it succeeds"`.
  - `task-service-write.test.ts`: `"setTaskStatus by an agent with a view grant is refused although the owner is Admin"`.
  - `server.test.ts`: `"list_notifications and mark_notifications_read refuse agent tokens"` (`isError`, text `"Agents have no inbox."`, service mocks not called); `"create_project passes the agent refusal through"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services lib/mcp/server.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** `actor-access.ts`, then swap the call sites, `resolveTaskContext`, `authorizeWithGate`, `createProject` and the MCP changes.
- [ ] **Step 4: Prove no permission call keeps the owner id.** Run: `grep -rnE -A2 "(requireViewAccess|requireEditAccess|requireFullAccess|checkSpaceAccess|canAccessSpace|getSpacePermission|getAccessibleSpaceIds)\(" lib/services lib/mcp --include="*.ts" --exclude="*.test.ts"`. Expected: the only hits are inside `actor-access.ts` and the assignee check on `r.userId`.
- [ ] **Step 5: Run everything.** Run in Docker: `pnpm vitest run lib/services lib/mcp app/actions && pnpm typecheck && pnpm test`. Expected: PASS, with every pre-existing `*-scope.test.ts` unchanged.
- [ ] **Step 6: Commit** `feat(agents): cap agent access by project grants`.

**Acceptance:** an agent reaches only granted projects, never above its owner's level; web behavior and query order unchanged; agents can't create projects or read the owner's inbox.

---

### Task 4: Authorship writes and reads in services + MCP author output

**Files:**
- Modify: `lib/notifications/create-notification.ts`, `lib/notifications/create-notification.test.ts`
- Modify: `lib/services/comment-service.ts`, `lib/services/task-service.ts`, `lib/services/attachment-service.ts`, `lib/mcp/server.ts`
- Tests: `lib/services/comment-service.test.ts`, `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`, `lib/services/attachment-service.test.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: `actorAgentId`, `actorDisplayName`, `withActorSource` (Task 1); `normalizeAgentFields`, `DELETED_AGENT_LABEL` (Task 1); `agent` table.
- Produces:
  - `CreateNotificationParams.actorAgentId?: string`; the insert writes `actorAgentId: actorAgentId ?? null`. Self filter and everything else unchanged.
  - Every `createNotifications({...})` call in `comment-service.ts`, `task-service.ts`, `attachment-service.ts` passes `actorAgentId: actorAgentId(actor)`.
  - `comment-service.createComment` inserts `agentId: actorAgentId(actor)`.
  - `task-service.createTask` / `createSubtask` insert `reporterAgentId: actorAgentId(actor)`.
  - `CommentWithReplies` gains `agentId: string | null; agentName: string | null; agentImage: string | null`. `commentColumns` adds `agentId: comment.agentId, agentName: agent.name, agentImage: agent.image`; both comment queries add `.leftJoin(agent, eq(comment.agentId, agent.id))` (a join, not an extra select). `assembleComments` runs `normalizeAgentFields`.
  - `loadTaskDetail` result gains `reporterAgent: { id: string; name: string; image: string | null } | null`. One extra select of `agent` only when the task's `reporterAgentId` is non-null; a missing row gives `{ id, name: "Deleted agent", image: null }`.
  - MCP `commentView` author per Design decision 16.
- Audit: every `writeActivityLog(` in `lib/services` that can run for a non-web actor passes its meta through `withActorSource(actor, ...)` (today the one exception pattern is `updateTask`'s description branch, which already does). Fix any call that doesn't.

- [ ] **Step 1: Write the failing tests.**
  - `create-notification.test.ts`: `"stores actor_agent_id when given"`; `"stores null actor_agent_id for human actors"`; `"still drops the owner from recipients for agent actions"`.
  - `comment-service.test.ts`: `"an agent comment stores agentId with the owner as author"` (recorded insert `objectContaining({ authorId: "owner1", agentId: "ag1" })`); `"agent comment notifications carry actorAgentId and the (agent) title"` (title starts with `"Release Bot (agent)"`); `"comment_added activity meta carries agentId for agents"`; `"maps a missing agent to Deleted agent"` (row `agentId: "ag9", agentName: null` -> `agentName: "Deleted agent"`, `agentImage: null`); `"web comments have null agent fields"`.
  - `task-service-write.test.ts`: `"createTask by an agent stores reporterAgentId and stamps task_created"`; `"assignTask by an agent notifies with actorAgentId"`; `"setTaskStatus by an agent stamps status_changed"`.
  - `task-service.test.ts`: `"loadTaskDetail returns reporterAgent for agent-created tasks"`; `"loadTaskDetail makes no agent query when reporterAgentId is null"`.
  - `attachment-service.test.ts`: `"agent upload notifies with actorAgentId"`.
  - `server.test.ts`: `"get_task marks comment authors human or agent"` (human `{ type: "human", id: "u1", name: "Dana" }`; agent `{ type: "agent", id: "ag1", name: "Release Bot", onBehalfOf: { id: "u1", name: "Dana" } }`).
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services lib/notifications lib/mcp/server.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** to the interfaces above; then run `grep -n "writeActivityLog(" lib/services/*.ts` and confirm the audit rule for each hit.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/services lib/notifications lib/mcp && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): stamp agent authorship on comments, tasks, activity and notifications`.

**Acceptance:** every MCP write by an agent leaves `agent_id` on its comment, activity row(s), notifications and created task; human writes leave it null; MCP comment output marks the author type.

---

### Task 5: Read models in app/ + duplicate copies

**Files:**
- Modify: `app/actions/task.ts` (`getTaskActivity`, `duplicateTask`), `app/actions/list.ts` (`duplicateList`), `app/actions/space-activity.ts`, `app/actions/workspace-overview.ts` (recent activity query + its `actorName` type), `app/api/me/notifications/route.ts`
- Create: `app/actions/task-activity-agent.test.ts`
- Modify: `app/actions/list-duplicate-limit.test.ts`

**Interfaces:**
- Consumes: `agent` table, `normalizeAgentFields`, `authorTypeOf` (Task 1).
- Produces:
  - `getTaskActivity` rows gain `agentId`, `agentName`, `agentImage` (via `.leftJoin(agent, eq(agent.id, activityLog.agentId))`, then `normalizeAgentFields`). Export `type TaskActivityEntry` with the row shape for the UI.
  - `space-activity.ts` rows gain `actorAgentId`, `actorAgentName`, `actorAgentImage` (same join + normalize); the search `or(...)` adds `ilike(agent.name, pattern)`.
  - `workspace-overview.ts` recent-activity rows gain the same three `actorAgent*` fields.
  - `/api/me/notifications` list items gain `actorType: "human" | "agent"`, `actorAgentId`, `actorAgentName`, `actorAgentImage` (join on the list query only; the two count queries are unchanged).
  - `duplicateTask`: subtasks copy `reporterAgentId: t.reporterAgentId`; the new parent gets none (the web user made it). `duplicateList` copies `reporterAgentId: t.reporterAgentId`.

- [ ] **Step 1: Write the failing tests.**
  - `task-activity-agent.test.ts` (authz-mock pattern from `app/actions/task-scope.test.ts`): `"getTaskActivity returns agent fields for agent rows"`; `"a deleted agent's row reads Deleted agent"`; `"human rows have null agent fields"`.
  - `list-duplicate-limit.test.ts`: `"duplicateList copies reporterAgentId"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run app/actions/task-activity-agent.test.ts app/actions/list-duplicate-limit.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agent fields in activity, overview and inbox payloads`.

**Acceptance:** every payload that carries an activity or notification author also carries the agent fields; duplicates keep agent authorship of copied tasks.

---

### Task 6 (UI): Agents settings page

**Files:**
- Create: `app/(app)/[workspaceId]/settings/agents/page.tsx`
- Modify: `app/(app)/[workspaceId]/settings/layout.tsx`, `components/workspace/settings-nav.tsx`
- Create: `components/workspace/agents-settings.tsx`, `components/workspace/agent-form-dialog.tsx`
- Create: `components/profile/token-reveal-dialog.tsx` (extracted from `components/profile/api-tokens-card.tsx`); Modify: `components/profile/api-tokens-card.tsx` to use it
- Modify: `components/profile/avatar-upload.tsx` (optional `uploadUrl?: string`, default `"/api/user/avatar"`, used for POST and DELETE)
- Modify: `app/(app)/[workspaceId]/api-tokens/page.tsx` (one hint line)

**Interfaces:**
- Consumes: `listAgents`, `AgentSummary`, `AGENT_GRANT_LEVELS`, `MAX_AGENTS_PER_WORKSPACE` (Task 2); the six actions in `app/actions/agent.ts`; the avatar route; `isMcpEnabled()`; `requireWorkspaceAdminPage`; `env.APP_URL`.
- Produces:
  - `SettingsNav` prop `showAgents: boolean`; item `{ label: "Agents", href: \`/${workspaceId}/settings/agents\` }` after "Limits" when true. The layout passes `showAgents={await isMcpEnabled()}`.
  - Page: `requireWorkspaceAdminPage(workspaceId)`; `notFound()` when MCP is off; loads `listAgents`, the workspace's non-archived projects (`id`, `name`, `isPrivate`, sidebar order) and `env.APP_URL`; `export const metadata = { title: \`Agents — ${PRODUCT_NAME}\` }`.
  - `TokenRevealDialog({ open, token, appUrl, onDone, title })`: the existing one-time reveal behavior unchanged (ignores outside click and Escape, hides the X, copy button + toast, filled-in Claude Code command, closes only on "I've copied it").
- Screen (copy exact):
  - Header "Agents", muted line "Agents work through MCP under their own name and avatar. Each one acts for the admin who issued its token and can only reach the projects you grant." Primary button "New agent" (disabled with tooltip "This workspace has 25 agents." at the limit).
  - `Table`: avatar (`UserAvatar` with the agent image key) + name; "For" (owner name or "Deleted User"); "Projects" (count, or "None"); "Access" ("Read only" / "Read and write"); "Token" ("Active · last used <relative>", "Never used", "Expired", or "No token"); row `DropdownMenu`: "Edit", "Issue new token", "Revoke token" (only with a token), "Delete" (error color). Empty state: "No agents yet."
  - `AgentFormDialog` (create and edit): Name (`Input`, max 60); Access (`Select`: "Read only", "Read and write", default "Read and write"); Token expires (`Select`, create only: 30 / 90 (default) / 365 days / "Never"); Projects: one row per project, name + `Select` ("No access" default, "View", "Edit", "Full access"); muted note "An agent never gets more access than the admin it acts for." Edit mode adds `AvatarUpload` with `uploadUrl={\`/api/workspaces/${workspaceId}/agents/${agentId}/avatar\`}`. Submit "Create agent" / "Save". Errors from actions go to a toast and the dialog stays open.
  - After create or "Issue new token": `TokenRevealDialog` titled "Token for <name>". "Issue new token" first asks (Dialog): "Issue a new token for <name>? The current token stops working now, and the agent will act for you from now on." Buttons "Cancel" / "Issue token".
  - "Revoke token": confirmation Dialog "Revoke <name>'s token? The agent stops working until you issue a new token." Buttons "Cancel" / "Revoke".
  - "Delete": standard confirmation Dialog (centered `TrashIcon` in a red circle, title "Delete <name>?", description "Its token stops working and its past comments and activity will show as Deleted agent. This can't be undone.", full-width "Cancel" + "Delete").
  - After each action: `router.refresh()`.
  - Personal API tokens page: muted line under the token card "Want an agent's updates to show under its own name? Workspace Owners and Admins can create agents in Workspace Settings → Agents."
- [ ] **Step 1: Build** the extraction first (`TokenRevealDialog`, `AvatarUpload.uploadUrl`), then the page, nav and components.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm vitest run components app lib`. Expected: PASS, no new findings.
- [ ] **Step 3: Manual check** in the browser (BrowserOS neo) against a local instance (`pnpm db:local` + `pnpm dev`): as Admin create "Release Bot" with View on project A and Edit on project B, copy the token, upload an avatar, edit grants, issue a new token (old token gets 401), revoke, delete. As a MEMBER the nav item is absent and `/settings/agents` redirects. With MCP off in Orbit the item is absent and the page 404s. Check dark mode, `rounded-xl` surfaces, focus rings.
- [ ] **Step 4: Commit** `feat(agents): agents settings page`.

**Acceptance:** an admin manages agents end to end from Workspace Settings; the token is shown once; the personal token page behaves as before.

---

### Task 7 (UI): Author display, agent badge and feed filter

**Files:**
- Create: `components/common/agent-badge.tsx`, `components/common/author-name.tsx`
- Modify: `components/task/task-activity-feed.tsx` (CommentItem header, ActivityRow, filter), `components/notifications/notification-panel.tsx`, `app/(app)/[workspaceId]/notifications/page.tsx`, `components/space/space-activity-feed.tsx`, `components/workspace-overview/recent-activity-feed.tsx`, `components/task/task-detail-panel.tsx` (Reporter), plus the full task page's reporter if it renders one (grep `reporterId` in `app/(app)/[workspaceId]/task`)

**Interfaces:**
- Consumes: `authorDisplay`, `matchesAuthorFilter`, `AuthorFilter` (Task 1); `CommentWithReplies` agent fields (Task 4); `reporterAgent` (Task 4); `TaskActivityEntry`, space-activity, overview and notification agent fields (Task 5).
- Produces:
  - `AgentBadge({ className?: string })`: `Badge` primitive, `variant="outline"`, `RobotIcon` from `@phosphor-icons/react` + text "Agent".
  - `AuthorName({ display: AuthorDisplay, className?: string })`: the name (existing font classes of each call site via `className`), then `AgentBadge` and a muted `text-base-content/60` "for <onBehalfOf>" when `display.type === "agent"`.
  - Avatars: agent rows use `UserAvatar` (or the local `avatarSrc` + `Avatar` where the file already uses raw `AvatarImage`) with `name = display.name`, `image = display.image`.
  - Feed filter: local state `AuthorFilter`, default `"all"`. A `Select` (items "All activity", "People", "Agents", `rounded-md` trigger, small size) above the feed list, rendered only when some loaded comment or activity row has an `agentId`. The `feed` memo filters top-level items with `matchesAuthorFilter(item.comment?.agentId ?? item.activity?.agentId, filter)`; replies are not filtered. Empty filtered state: "Nothing from agents yet." / "Nothing from people yet."
- [ ] **Step 1: Build** `AgentBadge`, `AuthorName`, then wire each surface listed in Files.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo, local instance, agent from Task 6 connected through Claude Code or an MCP client): the agent comments, creates a task, changes status, edits a title, assigns a member and mentions them. Expected: comment header shows the agent avatar, name, "Agent" badge and "for <admin>"; activity rows likewise; the filter appears and "Agents"/"People" split the feed; the assigned and mentioned member's inbox and bell show the agent with the badge, and the title reads "Release Bot (agent) assigned you ..."; Reporter shows the agent; Space Activity and Workspace Overview show the badge. Delete the agent: its rows read "Deleted agent". Human comments look exactly as before. Check dark mode and mobile width.
- [ ] **Step 4: Commit** `feat(agents): show agent authors with a badge and an activity filter`.

**Acceptance:** card items 2, 3 and 4 are visible in the UI; nothing changes for human-only feeds (the filter stays hidden).

---

### Task 8: Docs and CLAUDE.md

**Files:**
- Create: `docs/agents.md`
- Modify: `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/permission-model.md`
- `CLAUDE.md`: the lead applies the block below (implementer does not edit CLAUDE.md).

**Content:**
- `docs/agents.md`: status + date; what an agent is (Design decisions 1, 2, 3); data model table (both new tables, the five new columns, FKs and why none on the author columns); who manages agents and where (5, 6); permission formula and cut-off events (7, 8); what agents can't do (9); notifications (10); tokens, scope, limits (11); avatar (12); what is stamped and what isn't (13, 14); UI (badge, "for", filter rules, "Deleted agent") (15); API shapes (16); rate limits (17); account and agent deletion (agents are workspace data: `purgeUser` deletes the owner's agent tokens through the existing `api_token` delete, the agent row stays with "Deleted User" as owner until an admin issues a new token or deletes it; deleting an agent never deletes comments or activity; Trash and the task limit are unaffected, agent-created tasks count like any task); migration 0044.
- `docs/mcp.md`: new "## 13. Agents (0.10.0)" summarizing the agent token path in `resolveApiToken`, `actor.agent`, the actor-access wrappers, the two refusals, the `get_task` author shape and the log line; in section 2.1 add a bullet "Agent tokens (`api_token.agent_id`) are managed in Workspace Settings → Agents, never on this page; see `docs/agents.md`."; in the `Actor` code block add `agent?: ActorAgent`.
- `docs/mcp-user-guide.md`: new "## Agents" section: what changes for people reading the task (badge, "for"), how an admin creates one (Workspace Settings → Agents), connecting with the agent's token (same command), that `list_notifications`/`mark_notifications_read` and project creation are refused for agents, and that `assign_task` without `userId` assigns the admin the agent acts for. In the tool table, note on `get_task`: "comment authors are marked human or agent".
- `docs/permission-model.md`: section 2 table row "Create and manage agents | yes | yes | no | no"; new "## 9a. Agents" with the min(owner, grant) rule, "no grant = not found", the cut-off list and the `actor-access.ts` wrappers; section 10 rule: "Service permission checks go through `lib/services/actor-access.ts` with the `Actor`, never `lib/permissions` with `actor.userId`."

**Proposed CLAUDE.md block** (lead inserts it after "### MCP Server & API Tokens"; also add `| Agents | \`docs/agents.md\` |` to the Feature Docs table and append to the Account Deletion bullet "Agent tokens are `api_token` rows owned by the user, so the existing `apiToken` delete removes them; `agent` rows are workspace data and stay."):

```markdown
### Agents (MCP authors)
- **What:** named, workspace-owned identities for MCP clients (`agent` table, `db/schema/agent.ts`), not Better Auth users: no seat, no login, never members, never assignees or mention targets. Managed by Workspace **Owner/Admin** in Settings → **Agents** (`/[workspaceId]/settings/agents`, only while `isMcpEnabled()`), actions in `app/actions/agent.ts`, logic in `lib/agents.ts`. Max 25 per workspace.
- **Token:** an ordinary `api_token` row with `agent_id` (one active per agent). `resolveApiToken` returns the usual `Actor` with `userId` = the owner (the admin who created the agent or last issued its token) plus `actor.agent` (id, name, image, workspace, grants). Agent tokens never appear on the personal API tokens page and don't count toward its 20-token cap.
- **Permissions:** effective access = min(owner's live access, the agent's grant on that project, `agent_space_grant`); no grant = "not found". In `lib/services`, check access only through `lib/services/actor-access.ts` (`actorRequireViewAccess`, `actorRequireEditAccess`, `actorCheckSpaceAccess`, `actorAccessibleSpaceIds`, …) with the `Actor` — never call `lib/permissions` with `actor.userId`. For web actors the wrappers run exactly the old queries. Agents can't create projects and have no inbox. `removeMember` revokes the removed user's agent tokens for that workspace.
- **Authorship:** author columns keep the owner (`comment.author_id`, `activity_log.user_id`, `notification.actor_id`, `task.reporter_id`); the agent is in the nullable, FK-less `comment.agent_id`, `activity_log.agent_id`, `notification.actor_agent_id`, `task.reporter_agent_id`. Activity rows get it through `withActorSource(actor, meta)` (`writeActivityLog` lifts `meta.agentId` into the column), so **every non-web `writeActivityLog` call must wrap its meta in `withActorSource`**; comment/task inserts and `createNotifications` take `actorAgentId(actor)`. Readers left-join `agent` and use `normalizeAgentFields` / `authorDisplay` (`lib/author.ts`); a deleted agent shows "Deleted agent".
- **UI:** `AgentBadge` + `AuthorName` (`components/common/`) wherever an author is shown; the task activity feed's People/Agents filter appears only when the feed has an agent item.
- Spec: `docs/agents.md`.
```

- [ ] **Step 1: Write** the doc changes above, checking each claim against the merged code of Tasks 1-5 (names, messages, paths).
- [ ] **Step 2: Check.** Run in Docker: `pnpm docs:check`. Expected: PASS (README unaffected).
- [ ] **Step 3: Commit** `docs(agents): agents spec, MCP and permission docs`.

**Acceptance:** every rule in Design decisions appears in `docs/agents.md`; the CLAUDE.md block is in the task output for the lead.

---

### Task 9: Release 0.10.0

**Files:** `package.json`, `CHANGELOG.md`, `README.md` (generated block via `pnpm docs:sync`)

- [ ] **Step 1:** Confirm 0.9.0 is on `main` and this branch is rebased on it; `package.json` reads `0.9.0`.
- [ ] **Step 2:** Set `"version": "0.10.0"`. Add `## [0.10.0] - <release day, YYYY-MM-DD>` to `CHANGELOG.md`:
  - `### Added`: Agents: workspace Owners and Admins create named agents in Workspace Settings → Agents, each with its own MCP token, avatar and project-level access (View, Edit or Full access, never more than the admin it acts for), revocable at any time. Agents don't take a member seat and can't sign in. Comments, created tasks, status changes, edits, assignments and notifications made through an agent's token show the agent with an "Agent" badge and "for <admin>". The task activity feed can show only people or only agents. MCP `get_task` and the notifications API mark each author as human or agent.
  - `### Changed`: Removing a member also revokes the tokens of agents that act for them in that workspace. Agent tokens can't create projects or read notifications.
  - `### Upgrade notes`: Migration `0044_agents_as_authors` adds two tables and five nullable columns; it runs automatically on start and needs no manual step. Existing comments and activity stay attributed to people.
- [ ] **Step 3:** Run in Docker: `pnpm docs:sync && pnpm docs:check && pnpm typecheck && pnpm lint:tokens && pnpm test`, then the build command with the build env vars: `pnpm build`. Expected: all PASS.
- [ ] **Step 4: Commit** `Kanbanica 0.10.0` (version, changelog and README block in the same commit). Open the PR to `main`; after merge, `gh run watch` until `release.yml` tags `v0.10.0`.

**Acceptance:** CI green on `main`; tag `v0.10.0` and the GitHub Release exist with the changelog section as body.
