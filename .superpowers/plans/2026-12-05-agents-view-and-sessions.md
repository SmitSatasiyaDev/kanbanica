# Agent Sessions, Assignment and the Agents Page (card #62) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use anthology-superpowers:subagent-driven-development (recommended) or anthology-superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every MCP connection registers itself as a throwaway agent session, with no human step. A session's work shows under its own name. Tasks it creates or works on are assigned to it. A new Agents page, after My Tasks, shows what agents are working on now, what is assigned to them and what they finished, grouped by the person they act for. Ships as 0.11.0.

**Architecture:**
- A session is a row in the 0.10.0 `agent` table with `kind = 'session'`. All 0.10.0 authorship columns, readers, badges and "for <owner>" lines work for it unchanged.
- The server gives each Streamable HTTP connection a signed `Mcp-Session-Id` on `initialize`. The MCP route maps (token, connection) to the active session row and puts it on the `Actor` as `actor.session`: identity only, never access. Access stays the token's: the owner's live access, capped by the named agent's grants when the token is an agent token.
- `actorAgentId(actor)` returns the session id first, so every existing stamp (comments, activity, notifications, task reporter) records the session.
- One new table, `task_agent_assignee`, holds both "assigned to" and "working now" (a heartbeat).
- A pg-boss job ends idle sessions and deletes sessions that never wrote anything. Sessions that wrote anything are kept, so history always has a name.

**Tech Stack:** Next.js 16 App Router, TypeScript, Drizzle ORM + PostgreSQL, pg-boss, Vitest (node env), `@modelcontextprotocol/sdk` 1.x (Streamable HTTP), daisyUI tokens + `components/ui/` primitives, `@phosphor-icons/react`.

**Spec:** card #62 (the owner's request plus the owner's clarification, summarized below) + `CLAUDE.md` ("Agents as Authors", "MCP Server & API Tokens", "Real-time Sync", "Time Tracking"), `docs/agents.md`, `docs/mcp.md`, `docs/permission-model.md`, the 0.10.0 plan `.superpowers/plans/2026-12-05-agents-as-authors.md`.

Card #62, as clarified by the owner on 2026-12-05:
1. An agents' tasks page after My Tasks shows which tasks are assigned to agents and which tasks agents are working on right now.
2. Nobody adds agent entries by hand. The agent maintains its own entry. An agent is an anonymous, disposable identity. Thousands of sessions are created and destroyed, and nothing needs to list or manage them.
3. Tasks are assigned to the session doing the work. A task an agent session creates is assigned to it by default. Claiming a task assigns it too. People see which agent (session) is on which task.
4. A session can be given a name.
5. The 0.10.0 named agents stay, as an option for long-lived bots with restricted grants. Sessions are the default path and need no admin.

---

## Design decisions (Rulings)

Each: **Ruling**, why, cost if wrong.

1. **A session is an `agent` row with `kind = 'session'`, not a separate `agent_session` table.**
   - The four 0.10.0 authorship columns (`comment.agent_id`, `activity_log.agent_id`, `notification.actor_agent_id`, `task.reporter_agent_id`), their readers, `authorDisplay`, `AgentBadge`, the People/Agents feed filter and MCP author output all read `agent` by id, so they work for sessions with no change.
   - A separate table would need a second column on four tables and a second join in every reader (seven readers).
   - *Cost if wrong:* every named-agent query must say `kind = 'agent'`. Task 1 adds that filter to every query in `lib/agents.ts` and pins it with a test.

2. **Session identity rides on the MCP protocol session, not a tool argument and not a minted token.**
   - On an `initialize` request, the route returns a header `Mcp-Session-Id: <connectionId>`. Streamable HTTP clients, including Claude Code, send it back on every later request of that connection, so the model does nothing.
   - A per-call `sessionId` argument depends on the model remembering it.
   - A minted token can't be used: an MCP client can't swap its bearer token mid-run, and a new credential is something new to leak.
   - The transport stays stateless (a new server per request). In stateless mode the SDK skips session validation, so the header passes through untouched. A route test pins this.
   - *Cost:* subagents inside one Claude Code process share its connection and so share one session (they can still rename it). Clients that drop the header get no session, and their writes show under the token, as in 0.10.0.

3. **The connection id is signed and bound to the token.** Format: `<uuid>.<sig>`. `sig` is the first 22 base64url characters of HMAC-SHA256 over `"<tokenId>:<uuid>"`, keyed by SHA-256 of `"mcp-connection:" + APP_SECRET`. The route ignores a missing, malformed, forged or foreign id: no session, no error. The lookup also matches `token_id`. A leaked connection id is useless without the token, and an id can't be replayed with another token. *Cost:* rotating `APP_SECRET` drops every connection's session; clients get new ones on their next `initialize`.

4. **Sessions are created lazily, on the first `tools/call` of a connection.** `initialize` and `tools/list` write nothing. When the connection has no active session row, the route creates one. A per-user limit of 300 new sessions per hour (`mcp:session:<userId>`, shared limiter) applies. Over the limit, or with the limiter down, the call still runs, just without a session. Why: read-only probing and reconnect loops don't fill the table, and a session problem never breaks a tool call. *Cost:* a client stuck in a reconnect loop shows its work under the token after 300 sessions in an hour.

5. **A session's access is exactly its token's.** `actor.session` carries identity only: id, name, label and parent agent. All permission code keeps reading `actor.agent` (the named agent's grants) and `actor.userId`. A session from a personal token reaches what the person reaches. A session from a named agent's token is capped by that agent's grants. There are no per-session grants and no UI for them. The 0.10.0 agent refusals ("Agents can't create projects.", "Agents have no inbox.") still key on `actor.agent`, so a personal token's session keeps the token's abilities. *Cost:* a sandboxed session needs a named agent token.

6. **`actorAgentId(actor) = actor.session?.id ?? actor.agent?.id`.** `actorDisplayName` and `withActorSource` use the session first. Every existing stamp then records the session, with no change at the call sites. This is the one behavior change for existing users: comments and changes made through a personal token by a client that keeps its MCP session now show "<session name>", the "Agent" badge and "for <person>", instead of the person's own name. *Cost if the owner disagrees:* a per-token switch "sign as me" that skips session creation (one boolean column on `api_token`).

7. **Default session name: `"<base> · <first 4 characters of the connection uuid>"`.** The base is the named agent's name for agent tokens, otherwise the token's own name (for example "Claude Code laptop · 3fa2"). The text is trimmed to 60 characters. MCP `start_session({ name?, label? })` names the connection's session:
   - When the current session has not written anything yet, it is renamed in place.
   - Otherwise the current session ends and a new one starts on the same connection, so a new name never rewrites past history.
   - `label` (up to 200 characters) says what the session is doing and is shown on the Agents page.
   *Cost:* none.

8. **Session lifecycle.**
   - A session's `last_seen_at` is touched on use, throttled to once per 60 s in the `WHERE`.
   - A session idle for **8 hours** is ended, lazily by the route when the connection comes back and every 15 minutes by the sweep job. The connection then gets a new session on its next tool call.
   - `end_session` ends it now. An HTTP `DELETE /api/mcp` with the session header (which the spec says clients should send on exit) ends it too.
   - Ending a session clears its "working now" state but keeps its assignments.
   - The 8 hours cover a lunch break inside one Claude Code session. *Cost:* work after a longer pause shows under a new session name.

9. **Disposal keeps history.**
   - A session's `first_write_at` is set when it first calls a non-read-only tool, before the tool runs. Only sessions that wrote can be authors, assignees or claimants.
   - The sweep job hard-deletes sessions with no `first_write_at` once 24 hours have passed since they were last seen or ended.
   - Sessions that wrote are kept forever, as small rows of about 200 bytes. A comment by an ended session therefore still shows its name, the badge and "for <owner>". Deleting the workspace removes them by cascade.
   - *Cost:* at about 3,000 writing sessions a day, the table grows by about 1 million rows (about 200 MB) a year. The indexes below keep that cheap. A later archive could fold old rows into one "Ended session" row per owner.

10. **`agent.workspace_id` becomes nullable.** A personal token that covers every workspace makes sessions with no workspace. Restricted tokens and agent tokens set it. Readers join `agent` by id and never need its workspace. Named agents keep it, because their create path always sets it. *Cost:* `ALTER COLUMN ... DROP NOT NULL`, which is backward compatible.

11. **One table for "assigned" and "working now": `task_agent_assignee` with `working_since`, `last_seen_at` and `note`.**
    - Assigned = a row exists.
    - Working now = `working_since` is set, `last_seen_at` is within **30 minutes**, the session has not ended, and the task is open.
    - Separate claim and assignment tables would double the writes and queries for one fact, "this agent is on this task".
    *Cost:* history of past claims lives only in `activity_log` (`agent_work_started`, `agent_work_stopped`).

12. **Who assigns agents: agents assign themselves. People only see and remove.**
    - `create_task` / `create_subtask` by any agent actor (session or named agent) assign the new task to it by default (`assignSelf`, default `true`).
    - `start_work` assigns and marks it working. `assign_agent` assigns or unassigns the caller.
    - The web has no agent picker: thousands of disposable identities can't be listed. A person with Edit can remove an agent assignee from the task panel.
    - No new notification trigger: an agent assigning itself would notify only its own owner, whom the self-filter skips.
    *Cost:* people can't queue work for a named bot in 0.11.0; they still assign its owner or mention them.

13. **`start_work` needs Edit,** because it assigns, the same as `assign_task` for people. It allows at most 10 working tasks per agent identity, with a note up to 280 characters (plain text). Any successful tool call by an agent identity that names a `taskId` refreshes that row's `last_seen_at` (throttled to 60 s). `stop_work` clears working and keeps the assignment. Moving the task to a CLOSED status through the agent clears its working state. *Cost:* a reviewer agent with View can comment but not claim.

14. **Time tracking stays people-only.** `time_entry` allows one running timer per `user_id`, and an agent acts as its owner, so an agent timer would stop the owner's timer and bill the owner. The CLAUDE.md "Time Tracking" scope is unchanged. *Cost:* agent effort is not measured in hours.

15. **Agents page (`/[workspaceId]/agents`, sidebar item "Agents" right after "My Tasks").**
    - Shown while MCP is on, to ACTIVE non-guest members.
    - Three sections: "Working now", "Assigned to agents" (open tasks), "Done by agents (last 7 days)".
    - Within each section, rows are grouped by owner: "Your agents" first, then "<Name>'s agents". Each row shows the task, project, status, the agent's name (with "via <named agent>" for sessions of an agent token), its label, its note, and "since" or "done" times.
    - Ended sessions drop off "Working now". In "Assigned to agents" they carry an "Ended" badge.
    - Filter: "Everyone" / "Only mine".
    - Every task is limited to projects the viewer can access (`getAccessibleSpaceIds`). Caps: 200 rows for working and assigned, 100 for done.
    - It updates through `refreshWorkspace` plus a 60 s `router.refresh()` while the tab is visible.
    - There is no list of sessions anywhere.
    *Cost:* none.

16. **"Done by agents"** = tasks now in a CLOSED status whose latest `status_changed` activity row in the last 7 days has an `agent_id` and `meta.to` equal to the task's current status. The owner group is that row's `user_id`. No new column. *Cost:* none.

17. **Where agent assignees show:** task detail (panel and full page), List rows, Board cards, the Sprint list view and MCP `get_task`. **Not** shown in the Backlog, closed sprint view, Calendar, search palette, My Tasks, CSV export or filters. *Cost if wrong:* each surface adds one `loadAgentAssigneesByTask` call plus the chips component.

18. **Named agents (0.10.0) are unchanged and stay admin-managed.** Every query in `lib/agents.ts` adds `eq(agent.kind, "agent")`, so sessions never count toward the 25-agent cap, never collide with names and never appear in Settings → Agents. The name unique index is rebuilt as partial (`WHERE kind = 'agent'`). A session started on an agent token has `parent_agent_id` = that agent (plain text, no FK, so deleting the agent keeps its sessions' history; they then show "via Deleted agent"). *Cost:* none.

19. **Activity meta key `agentId` is reserved.** `writeActivityLog` lifts `meta.agentId` into `activity_log.agent_id`, the actor stamp. A row about *another* agent (a person removing an agent assignee) stores it as `targetAgentId` plus `agent_name`. *Cost if missed:* a person's action would show as written by the agent. A test pins it.

20. **Scale and index plan.**
    - `agent`:
      - `agent_session_connection_idx` (`token_id`, `connection_id`) where `kind = 'session'` (the route lookup).
      - `agent_session_idle_idx` (`last_seen_at`) where `kind = 'session' and ended_at is null` (idle sweep).
      - `agent_session_purge_idx` (`last_seen_at`) where `kind = 'session' and first_write_at is null` (purge).
      - The existing `agent_owner_user_id_idx` (owner grouping).
      - `agent_workspace_name_unique` rebuilt partial (`where kind = 'agent'`).
    - `task_agent_assignee`:
      - Unique (`task_id`, `agent_id`).
      - (`agent_id`).
      - (`workspace_id`).
      - `task_agent_assignee_working_idx` (`workspace_id`, `last_seen_at`) where `working_since is not null`.
    - `activity_log`: `activity_log_agent_status_idx` (`created_at`) where `agent_id is not null and event_type = 'status_changed'`.
    - The sweep works in batches of 5,000 rows, at most 20 batches per run.
    *Cost:* none.

21. **No new credentials and no new rate-limit keys for tools.** Sessions share their token's bucket and the owner's write and create budgets. `start_session` is a write. *Cost:* none.

22. **Migration `0045_agents_view_and_sessions`.** Additive except for two backward-compatible statements: `ALTER TABLE "agent" ALTER COLUMN "workspace_id" DROP NOT NULL` and the rebuild of `agent_workspace_name_unique` (drop + create partial). Every existing row stays valid, since all are named agents and already unique. No backfill: `kind` defaults to `'agent'`. *Cost:* none.

23. **Base branch.** Branch `feat/agents-view-and-sessions` from `main` after `v0.10.0` is tagged. If another migration lands first, delete the generated SQL, snapshot and journal entry, then rerun `pnpm db:generate --name agents_view_and_sessions`. The migration test finds the file by its suffix.

## Global Constraints

- Follow `CLAUDE.md` on the base branch. Task logic lives in `lib/services/*` and takes an `Actor`. A location always comes from the resource's own row (`resolveTaskContext`).
- Permission checks in services only through `lib/services/actor-access.ts`. `actor.session` never affects access.
- **Web actors run the same DB selects in the same order as before.** A new select in an existing function goes after every existing select (`test/authz-mock.ts` feeds `db.select` from an ordered queue; an empty queue gives `[]`). Joins are fine. Every existing `*-scope.test.ts` and `lib/services/*.test.ts` passes unchanged. A new write for agent actors is guarded by `actorAgentId(actor)`, so web actors record no new write.
- Every query meaning "named agent" includes `eq(agent.kind, "agent")`. Every query meaning "session" includes `eq(agent.kind, "session")`.
- Activity meta never holds another agent under the key `agentId` (Ruling 19). Every non-web `writeActivityLog` wraps its meta in `withActorSource(actor, meta)`.
- IDs via `crypto.randomUUID()`. New tables have `created_at` / `updated_at` (`timestamptz`, not null, default now), and `updated_at` is set by hand on each write.
- Every mutation calls `refreshWorkspace(workspaceId, paths?)` after it writes. Assignment and working changes add `/${workspaceId}/agents`. Session start, rename and end refresh nothing, because nothing visible changes until the session writes.
- MCP error text reaching the model comes only from `SAFE_ERRORS` or fixed strings in `lib/mcp/server.ts`.
- Constants (`lib/agent-limits.ts`, pure, client-safe):
  - `SESSION_IDLE_END_MS = 28_800_000`
  - `SESSION_PURGE_AFTER_MS = 86_400_000`
  - `SESSION_TOUCH_THROTTLE_MS = 60_000`
  - `SESSIONS_PER_USER_PER_HOUR = 300`
  - `SESSION_NAME_MAX_LENGTH = 60`
  - `SESSION_LABEL_MAX_LENGTH = 200`
  - `WORK_LIVE_MS = 1_800_000`
  - `WORK_TOUCH_THROTTLE_MS = 60_000`
  - `MAX_WORKING_PER_AGENT = 10`
  - `WORK_NOTE_MAX_LENGTH = 280`
  - `AGENTS_DONE_WINDOW_DAYS = 7`
  - `AGENTS_OVERVIEW_CAP = 200`
  - `AGENTS_DONE_CAP = 100`
  - `SESSION_SWEEP_BATCH = 5000`
  - `SESSION_SWEEP_MAX_BATCHES = 20`
  - `SESSION_SWEEP_CRON = "*/15 * * * *"`
- Exact copy (errors):
  - `"This connection has no agent session. Use an MCP client that keeps its session (Claude Code does), or an agent token."`
  - `"Names are 1 to 60 characters."`
  - `"Keep the label under 200 characters."`
  - `"This agent is already working on 10 tasks. Call stop_work on one first."`
  - `"Keep the note under 280 characters."`
- Exact copy (UI):
  - Sidebar: `"Agents"`.
  - Sections: `"Working now"`, `"Assigned to agents"`, `"Done by agents (last 7 days)"`.
  - Groups: `"Your agents"`, `"<name>'s agents"`.
  - Filter: `"Everyone"` / `"Only mine"`.
  - Badge: `"Ended"`.
  - Session display: `"<session name>"`, then the `AgentBadge`, then the muted `"via <agent> · for <owner>"`, or `"for <owner>"` without a parent agent.
- UI: only `components/ui/` primitives, daisyUI tokens (`text-base-content/60` muted, `bg-elevated` surfaces, `bg-success` live dot), `rounded-xl` surfaces, `rounded-md` controls. No `window.confirm`. Copy says "project", never "space". `pnpm lint:tokens` passes. US English everywhere.
- Tests, typecheck, lint and build run in Docker, mounting only the worktree root, from that root:
  `docker run --rm -v "$PWD":/w -v kanbanica_node_modules:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && <CMD>'`
  "Run in Docker: `<CMD>`" below means that command. For `pnpm build` add `-e DATABASE_URL=postgresql://build:build@localhost:5432/build -e APP_SECRET=build-time-placeholder-value-000000000000 -e NEXT_TELEMETRY_DISABLED=1` before the image name.
- `pnpm lint` is advisory. For touched files, `pnpm exec biome check <files>` reports no new findings.
- Commits end with the attribution line from the session's system reminder. The PR targets `main`.

## Review Focus

1. **A forged, foreign or replayed `Mcp-Session-Id`** (another token's id, a bad signature, a made-up uuid). Expected: the call runs with no session, as the token. It never runs as another token's session and creates no row for the forged id. Tests: Task 2, `agent-sessions.test.ts` "verifyConnectionId rejects another token's id and a bad signature" and `app/api/mcp/route.test.ts` "a forged session header runs without a session".
2. **The Agents page shows a task from a private project the viewer can't open** (worked on by someone else's session). Expected: absent from every section. Test: Task 6, `agents-overview.test.ts` "returns only tasks in projects the viewer can access".
3. **The purge deletes a session that history points at.** Expected: only sessions with no `first_write_at` are deleted, and `first_write_at` is set before the write tool runs. Tests: Task 2, `server.test.ts` "a write tool marks the session before running"; Task 5, `agent-session-sweep.test.ts` "purges only write-less sessions".
4. **A session from a named agent's token reaches a project outside that agent's grants.** Expected: "not found", exactly as without a session. Test: Task 2, `server.test.ts` "a session on an agent token keeps the agent's grant cap".
5. **A person removes an agent assignee: the activity row must not look written by the agent.** Expected: `activity_log.agent_id` is null and the target is in `meta.targetAgentId`. Test: Task 3, `agent-assignment-service.test.ts` "removing an agent keeps the target out of the actor stamp".

---

## Order and parallelism

| Task | Title | Depends on | Runs in parallel with | UI |
|------|-------|------------|-----------------------|----|
| 1 | Schema, migration 0045, actor session identity, author `via`, named-agent filter | base branch | none (first) | |
| 2 | Connection sessions: route, registry, start/end tools, write mark, comment `via` | 1 | 5, 6 | |
| 3 | Agent assignment: self-assign, auto-assign on create, remove, task detail data | 2 (same `server.ts`) | 5, 6 | |
| 4 | Working now: start/stop work, heartbeat, close hook | 3 (same `server.ts`, `task-service.ts`) | 5, 6 | |
| 5 | Session sweep job | 1 | 2, 3, 4, 6 | |
| 6 | Read models: Agents overview, `via` in app readers | 1 | 2, 3, 4, 5 | |
| 7 | Agents page + sidebar item | 6 | 8, 9 | UI |
| 8 | Task surfaces: chips, agents block, feed labels, author `via` | 3, 4, 6 | 7, 9 | UI |
| 9 | Docs + CLAUDE.md block | 2–6 | 7, 8 | |
| 10 | Release 0.11.0 | all | none (last) | |

File sets: Tasks 2, 3 and 4 all edit `lib/mcp/server.ts` and `lib/mcp/server.test.ts`, and Tasks 3 and 4 both edit `lib/services/task-service.ts`, so 2 → 3 → 4 run in order. Task 5 = `lib/agent-session-sweep.ts`, `lib/worker/*`. Task 6 = `lib/services/agents-overview.ts`, `app/actions/task.ts`, `space-activity.ts`, `workspace-overview.ts`, `app/api/me/notifications/route.ts`. Task 7 = `agents` page, `components/agents/*`, `workspace-shell.tsx`. Task 8 = `components/task/*`, `components/common/*`, the list page loader and views, `app/actions/sprint.ts`, `components/sprint/sprint-list-view.tsx`, `app/actions/agent-assignee.ts`. One PR, `feat/agents-view-and-sessions`.

---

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

### Task 2: Connection sessions (route, registry, start/end tools, write mark, comment `via`)

**Files:**
- Create: `lib/agent-sessions.ts`, `lib/agent-sessions.test.ts`
- Modify: `app/api/mcp/route.ts`, `app/api/mcp/route.test.ts`
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`
- Modify: `lib/services/comment-service.ts`, `lib/services/comment-service.test.ts`

**Interfaces:**
- Consumes: Task 1 (`agent` session columns, `ActorSession`, `tokenName`, limits); `consumeRateLimits`; `env.APP_SECRET`.
- Produces (`lib/agent-sessions.ts`, server-only):
  ```ts
  export const SESSION_UNAVAILABLE_ERROR = "This connection has no agent session. Use an MCP client that keeps its session (Claude Code does), or an agent token.";
  export const SESSION_NAME_ERROR = "Names are 1 to 60 characters.";
  export const SESSION_LABEL_ERROR = "Keep the label under 200 characters.";
  export function newConnectionId(tokenId: string): string;                         // `${uuid}.${sig}`
  export function verifyConnectionId(value: string | null, tokenId: string): string | null; // the uuid, or null
  export function withConnectionSession(actor: Actor, connectionUuid: string, now?: Date): Promise<Actor>;
  export function startNamedSession(actor: Actor, input: { name?: string; label?: string }, now?: Date): Promise<{ ok: true; sessionId: string; name: string; label: string | null; renamed: boolean } | { error: string }>;
  export function endConnectionSession(actor: Actor, now?: Date): Promise<{ ok: true; ended: boolean }>;
  export function markSessionWrite(actor: Actor, now?: Date): Promise<void>;
  export function defaultSessionName(actor: Actor, connectionUuid: string): string;
  ```
  - `verifyConnectionId`: null for null, values longer than 100 characters, a malformed value or a signature mismatch. Compare signatures with `timingSafeEqual`.
  - `withConnectionSession`:
    1. No `actor.tokenId` → actor unchanged.
    2. One select of `agent` where `kind = 'session'`, `tokenId`, `connectionId` and `endedAt IS NULL`, ordered by `createdAt desc`, limit 1.
    3. Found but `isSessionIdle` → set `endedAt = now` (`updatedAt` too), clear `workingSince` / `note` on its `task_agent_assignee` rows, and treat it as not found.
    4. Found → fire-and-forget touch of `lastSeenAt` where `last_seen_at < now - SESSION_TOUCH_THROTTLE_MS`.
    5. Not found → `consumeRateLimits([{ key: \`mcp:session:${actor.userId}\`, limit: SESSIONS_PER_USER_PER_HOUR, windowMs: 3_600_000 }])`. If refused or the limiter throws: return the actor unchanged (log one line). Otherwise insert `{ id, kind: "session", workspaceId: actor.workspaceId, ownerUserId: actor.userId, name: defaultSessionName(...), image: null, scope: actor.scope, parentAgentId: actor.agent?.id ?? null, tokenId, connectionId, lastSeenAt: now }`.
    6. Return `{ ...actor, session: { id, name, label, parentAgentId, hasWritten: firstWriteAt !== null } }`. `actor.workspaceId` is unchanged.
  - `defaultSessionName`: `` `${actor.agent?.name ?? actor.tokenName ?? "MCP session"} · ${uuid.slice(0, 4)}` ``, trimmed to 60.
  - `startNamedSession`:
    - No `actor.session` → `SESSION_UNAVAILABLE_ERROR`.
    - Name trimmed 1 to 60 when given, else `SESSION_NAME_ERROR`. Label trimmed, up to 200, else `SESSION_LABEL_ERROR`. An empty label clears it.
    - `!hasWritten` → update the name and label in place, `renamed: true`.
    - Otherwise, in one transaction: end the current row and insert a new session row on the same `tokenId` / `connectionId` with the given name (or a new default name) and label, `renamed: false`.
  - `endConnectionSession`: no session → `{ ok: true, ended: false }`. Otherwise set `endedAt`, clear the working state on its assignee rows, and refresh `/${ws}/agents` for each workspace whose rows changed.
  - `markSessionWrite`: no-op when there is no session or `hasWritten`. Otherwise `update(agent).set({ firstWriteAt: now, updatedAt: now }).where(and(eq(agent.id, id), isNull(agent.firstWriteAt)))`, awaited.
- Produces (`app/api/mcp/route.ts`):
  - After the body is parsed: `initialize` (any JSON-RPC message in the body with `method === "initialize"`) → `connectionId = newConnectionId(actor.tokenId)`, with no DB write.
  - Otherwise, when the body holds a `tools/call` and `verifyConnectionId(request.headers.get("mcp-session-id"), actor.tokenId)` returns a uuid → `actor = await withConnectionSession(actor, uuid)`.
  - After `transport.handleRequest`, for `initialize`, return a new `Response` with the same body and status, with the headers copied plus `Mcp-Session-Id: <connectionId>`.
  - `DELETE`: switch (404) → origin (403) → token (401) → verified header → `endConnectionSession(await withConnectionSession(actor, uuid))` → `204`. A missing or invalid header also gives `204`. `GET` stays `405`.
- Produces (`lib/mcp/server.ts`):
  - In `define`, for non-read-only tools, after the read-only check and the write rate limit and before `def.run`: `await markSessionWrite(actor)`.
  - The log line adds `session=${actor.session?.id ?? "-"}` after `agent=`.
  - New tool `start_session` `{ name?: z.string().max(60), label?: z.string().max(200) }`, write. Description: "Name this connection's agent session, and optionally say what it is working on (label). Your comments, changes and tasks show under this name with an Agent badge. Calling it after the session has already written something starts a fresh session with the new name. Use one session per piece of work." Returns `{ sessionId, name, label, renamed }`.
  - New tool `end_session` (no params), write, idempotent. Description: "End this connection's agent session when its work is done. It stops showing as working. A later call starts a new session automatically." Returns `{ ended }`.
  - `commentAuthor` for agent comments adds `via` (`authorDisplay(...).via`) and `session: boolean` (`agentKind === "session"`).
  - `SAFE_ERRORS` gains the three session messages. Tool count: 28.
- Produces (`lib/services/comment-service.ts`): `CommentWithReplies` gains `agentKind: string | null`, `agentParentId: string | null` and `agentParentName: string | null`, via `const parentAgent = alias(agent, "parent_agent")` and `.leftJoin(parentAgent, eq(agent.parentAgentId, parentAgent.id))` on both comment queries. No new select.

- [ ] **Step 1: Write the failing tests.**
  - `agent-sessions.test.ts`:
    - `"newConnectionId round-trips through verifyConnectionId for the same token"`.
    - `"verifyConnectionId rejects another token's id and a bad signature"`.
    - `"rejects values over 100 characters"`.
    - `"withConnectionSession reuses the active session and throttles the touch"`.
    - `"creates a session named after the token"` (`"Claude Code laptop · 3fa2"`) / `"after the named agent"` (parent set, scope copied, `workspaceId` copied from the actor, can be null).
    - `"ends an idle session, clears its working rows and creates a new one"`.
    - `"over the hourly limit the actor is returned unchanged"`, `"with the limiter down the actor is returned unchanged"`.
    - `"startNamedSession renames in place before any write"`.
    - `"after a write it ends the old session and starts a new one on the same connection"`.
    - `"refuses without a session"`, `"refuses a 61-character name and a 201-character label"`.
    - `"endConnectionSession clears working state and refreshes the agents page"`.
    - `"markSessionWrite runs once and never for sessions that already wrote"`.
  - `route.test.ts` (real `WebStandardStreamableHTTPServerTransport`, mocked token and services):
    - `"initialize returns a signed Mcp-Session-Id and writes nothing"`.
    - `"tools/list with the session header succeeds on the stateless transport"`.
    - `"a tools/call with a valid header runs with the connection session"`.
    - `"a forged session header runs without a session"`.
    - `"DELETE ends the connection session and returns 204"`, `"DELETE without a token returns 401"`.
  - `server.test.ts`:
    - `"tool count is 28"`.
    - `"a write tool marks the session before running"` (`markSessionWrite` called before the service mock; read tools never call it).
    - `"a session on an agent token keeps the agent's grant cap"` (the service receives `actor.agent.grants` unchanged).
    - `"start_session and end_session return their results"`.
    - `"get_task marks session comments with session and via"`.
  - `comment-service.test.ts`: `"session comments carry kind and the parent agent's name"`, `"web comments have null agent fields"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/agent-sessions.test.ts app/api/mcp lib/mcp/server.test.ts lib/services/comment-service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/api/mcp && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:** connect Claude Code to a local instance with a personal token, post a comment, then call `start_session` with a name and post another. Expected: the first shows "<token name> · xxxx" with the Agent badge and "for <you>"; the second shows the new name. Quitting Claude Code sends a DELETE, if the client does, and the session ends.
- [ ] **Step 6: Commit** `feat(agents): self-registered agent sessions per MCP connection`.

**Acceptance:** every MCP connection from a session-keeping client writes under its own disposable agent identity with no human step. Forged headers do nothing. Access is unchanged.

---

### Task 3: Agent assignment (self-assign, auto-assign on create, remove, task detail data)

**Files:**
- Create: `lib/services/agent-assignment-service.ts`, `lib/services/agent-assignment-service.test.ts`
- Create: `app/actions/agent-assignee.ts`, `app/actions/agent-assignee.test.ts`
- Modify: `lib/services/task-service.ts` (`createTask`, `createSubtask`, `loadTaskDetail`), `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`
- Modify: `lib/services/cursor.ts` (cursor kind `agent_tasks`, the `my_tasks` shape)
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: Task 1 (`taskAgentAssignee`, `actorAgentId`, `isWorkLive`), Task 2 (`actor.session`, `SESSION_UNAVAILABLE_ERROR`), `resolveTaskContext`, `actorSpacePermission`, `actorAccessibleSpaceIds`, `allowedWorkspaces`, `withActorSource`, `MyTask`.
- Produces (`lib/services/agent-assignment-service.ts`):
  ```ts
  export type AgentAssigneeView = {
    agentId: string; name: string; kind: "agent" | "session"; via: string | null;
    ownerUserId: string; ownerName: string | null; label: string | null; ended: boolean;
    working: { since: Date; lastSeenAt: Date; note: string | null; live: boolean } | null;
  };
  export function assignSelf(actor: Actor, taskId: string, opts?: { unassign?: boolean }): Promise<{ ok: true; changed: boolean; agentAssignees: AgentAssigneeView[] } | TaskServiceError>;
  export function insertSelfAssignment(tx: DbOrTx, actor: Actor, taskId: string, workspaceId: string, now: Date): Promise<void>; // no-op without actorAgentId
  export function removeAgentAssignee(actor: Actor, taskId: string, agentId: string): Promise<{ ok: true; changed: boolean } | TaskServiceError>; // web
  export function loadAgentAssigneesByTask(taskIds: string[], now?: Date): Promise<Map<string, AgentAssigneeView[]>>;
  export function listAgentTasks(actor: Actor, opts: { includeCompleted?: boolean; limit?: number; cursor?: string }): Promise<{ ok: true; tasks: (MyTask & { working: boolean })[]; nextCursor: string | null } | TaskServiceError>;
  ```
  - `assignSelf`:
    1. Read-only → `READ_ONLY_ERROR`. No `actorAgentId(actor)` → `SESSION_UNAVAILABLE_ERROR`.
    2. `resolveTaskContext` → else `"Task not found"`. `actorSpacePermission` ≥ edit → else `"Forbidden"`.
    3. Insert `onConflictDoNothing().returning()` (`assignedByUserId: actor.userId`), or delete `.returning()`. `changed` = a row was affected.
    4. When changed, log `agent_assignee_added` / `agent_assignee_removed` with `withActorSource(actor, {})`, where the actor stamp *is* the assignee.
    5. Refresh `[...taskRevalidatePaths(ctx), \`/${ws}/agents\`]` with `{ taskId }`.
  - `insertSelfAssignment`: inside the creating transaction, after the task insert: insert `{ id, taskId, agentId: actorAgentId(actor), workspaceId, assignedByUserId: actor.userId, createdAt: now, updatedAt: now }` `onConflictDoNothing()`.
  - `removeAgentAssignee` (web): `resolveTaskContext` → `actorSpacePermission` ≥ edit → delete the row; when deleted, log `agent_assignee_removed` with meta `{ targetAgentId: agentId, agent_name }` (no `agentId` key), then refresh.
  - `loadAgentAssigneesByTask`: no query for `[]`. Otherwise one select joining `agent`, `parent_agent` alias and the owner `user`. `ended` = session `endedAt` set, or `isSessionIdle`. `working` is non-null when `workingSince` is set, with `live = !ended && isWorkLive(...)`. Order: live working, then working, then by `createdAt`.
  - `listAgentTasks`: the identity is `actorAgentId(actor)` (else `SESSION_UNAVAILABLE_ERROR`). Tasks come from `task_agent_assignee` for that id, limited to `actorAccessibleSpaceIds` across `allowedWorkspaces(actor)`, with the filters, order, paging (cursor kind `agent_tasks`, default 50, max 200) and `MyTask` shape of `listMyTasks`, plus `working`.
- `createTask` / `createSubtask`: `CreateTaskInput` / `CreateSubtaskInput` gain `assignSelf?: boolean` (default `true`). When `actorAgentId(actor)` and `assignSelf !== false`, call `insertSelfAssignment` in the same transaction, after the task insert. Web actors: no change.
- `loadTaskDetail` gains `agentAssignees: AgentAssigneeView[]` from `loadAgentAssigneesByTask([taskId])` **after every existing select**. `reporterAgent` gains `via: string | null` through a `parent_agent` alias join on its existing select.
- Web action `app/actions/agent-assignee.ts`: `removeAgentAssigneeAction(taskId: string, agentId: string): Promise<{ ok: true } | { error: string }>` (session → `webActor`).
- MCP:
  - `assign_agent` `{ taskId, unassign? }`, write, idempotent. Description: "Assign this agent session to a task, or remove it with unassign: true. People see it as the agent on the task. Needs Edit permission. To assign a person use assign_task."
  - `list_agent_tasks` `{ includeCompleted?, limit?, cursor? }`, read. Description: "List the tasks assigned to this agent session (or to this named agent when the client keeps no session), with the list_my_tasks fields plus working. Use it to pick up where you left off."
  - `create_task` and `create_subtask` gain `assignSelf?: z.boolean()` ("Assign the new task to this agent session. Default true.").
  - `get_task` adds `agentAssignees: [{ id, name, session, via, owner: { id, name }, label, ended, working: { since, note } | null }]`, with `working` set for live work only.
  - Tool count: 30.

- [ ] **Step 1: Write the failing tests.**
  - `agent-assignment-service.test.ts` (authz-mock pattern):
    - `"assignSelf assigns the session and logs agent_assignee_added stamped with it"`.
    - `"assigning twice changes nothing and logs once"`.
    - `"unassign deletes and logs agent_assignee_removed"`.
    - `"a personal token without a session gets the no-session message"`.
    - `"a named agent token without a session assigns the named agent"`.
    - `"a view-only owner gets Forbidden"`.
    - `"removing an agent keeps the target out of the actor stamp"`: web meta `{ targetAgentId: "s1", agent_name: "Claude Code laptop · 3fa2" }`, no `agentId` key.
    - `"loadAgentAssigneesByTask makes no query for an empty list"`.
    - `"marks ended and idle sessions ended and their work not live"`.
    - `"listAgentTasks returns only tasks in projects the token reaches"`.
    - `"refresh paths include /ws-1/agents"`.
  - `task-service-write.test.ts`:
    - `"createTask by a session assigns the task to it in the same transaction"`.
    - `"assignSelf false skips it"`.
    - `"createSubtask by a named agent assigns the agent"`.
    - `"a web createTask records no agent assignee write"`.
  - `task-service.test.ts`: `"loadTaskDetail returns agentAssignees from a select after all existing ones"`, `"reporterAgent carries via for a session of a named agent"`.
  - `agent-assignee.test.ts`: `"unauthorized without a session"`, `"passes the web actor"`.
  - `server.test.ts`:
    - `"tool count is 30"`.
    - `"assign_agent returns agent assignees"`.
    - `"list_agent_tasks pages with nextCursor"`.
    - `"create_task passes assignSelf through"`.
    - `"get_task lists agentAssignees with live working only"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/agent-assignment-service.test.ts lib/services/task-service-write.test.ts lib/services/task-service.test.ts app/actions/agent-assignee.test.ts lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agents assign themselves to their tasks`.

**Acceptance:** a task an agent session creates is assigned to it. An agent can assign itself or step off. People see agent assignees in task data and can remove one.

---

### Task 4: Working now (start/stop work, heartbeat, close hook)

**Files:**
- Modify: `lib/services/agent-assignment-service.ts`, `lib/services/agent-assignment-service.test.ts`
- Modify: `lib/services/task-service.ts` (`setTaskStatus`), `lib/services/task-service-write.test.ts`
- Modify: `lib/mcp/server.ts`, `lib/mcp/server.test.ts`

**Interfaces:**
- Consumes: Task 3 (the service file and `AgentAssigneeView`), Task 1 limits.
- Produces (added to `agent-assignment-service.ts`):
  ```ts
  export const WORK_LIMIT_ERROR = "This agent is already working on 10 tasks. Call stop_work on one first.";
  export const WORK_NOTE_TOO_LONG_ERROR = "Keep the note under 280 characters.";
  export function startWork(actor: Actor, taskId: string, note?: string, now?: Date): Promise<{ ok: true; resumed: boolean } | TaskServiceError>;
  export function stopWork(actor: Actor, taskId: string): Promise<{ ok: true; stopped: boolean } | TaskServiceError>;
  export function touchWork(actor: Actor, taskId: string, now?: Date): void;
  export function endWorkOnClose(actor: Actor, taskId: string): Promise<void>;
  ```
  - `startWork`:
    - The `assignSelf` checks (read-only, identity, task, Edit). Note trimmed, over 280 → `WORK_NOTE_TOO_LONG_ERROR`, empty → null.
    - A row that is already live: update `lastSeenAt`, plus `note` when given. `resumed: true`, no log.
    - Otherwise count this identity's rows with live working; 10 or more → `WORK_LIMIT_ERROR`.
    - Upsert on (`task_id`, `agent_id`): set `workingSince = now`, `lastSeenAt = now`, `note`. This also assigns when there was no row.
    - Log `agent_work_started` with `withActorSource(actor, { note })` and refresh as in `assignSelf`.
  - `stopWork`: the same checks except Edit (View is enough to step off). Set `workingSince = null`, `note = null` where `workingSince` is not null. When a row changed, log `agent_work_stopped` with `withActorSource(actor, { reason: "stopped" })` and refresh. `stopped: false` otherwise.
  - `touchWork`: no query when `actorAgentId(actor)` is undefined. Otherwise a fire-and-forget update of `lastSeenAt = now` where `agentId`, `taskId`, `workingSince` is not null and `last_seen_at < now - WORK_TOUCH_THROTTLE_MS`. Errors are logged, never thrown.
  - `endWorkOnClose`: a no-op without `actorAgentId`. Otherwise clear the working state on this identity's row for the task; when one changed, log `agent_work_stopped` with `{ reason: "completed" }`.
- `setTaskStatus`: after the existing notification block, `if (newStatus.type === "CLOSED") await endWorkOnClose(actor, taskId);` (no write for web actors).
- MCP:
  - `start_work` `{ taskId, note?: z.string().max(280) }`, write, idempotent. Description: "Say you are working on a task now. It assigns the task to this agent session and shows it as Working now on the task and the Agents page. Call it when you start, and again with a new note when your focus changes. Any call that names this task keeps it alive; after 30 minutes without one it stops showing. Call stop_work when you stop; complete_task ends it too."
  - `stop_work` `{ taskId }`, write, idempotent. Description: "Say you stopped working on a task. You stay assigned; use assign_agent with unassign: true to step off."
  - In `define`: after a successful call (`!result.isError`) whose args hold a string `taskId`, call `touchWork(actor, args.taskId)`.
  - Tool count: 32.

- [ ] **Step 1: Write the failing tests.**
  - `agent-assignment-service.test.ts`:
    - `"startWork assigns and marks working, logging agent_work_started"`.
    - `"starting again while live only refreshes lastSeenAt and the note"`.
    - `"starting after 30 idle minutes logs again"`.
    - `"the 11th live task is refused"`.
    - `"a note over 280 characters is refused"`.
    - `"a view-only owner can't start work"`.
    - `"stopWork keeps the assignment and logs; a second stop returns stopped false"`.
    - `"touchWork runs no query without an agent identity and throttles in the WHERE"`.
    - `"endWorkOnClose clears working with reason completed"`.
  - `task-service-write.test.ts`: `"a session moving a task to a CLOSED status ends its work"`, `"a web actor closing a task makes no task_agent_assignee write"`.
  - `server.test.ts`:
    - `"tool count is 32"`.
    - `"a successful call naming a taskId touches work; a failed call does not"`.
    - `"start_work and stop_work return their results"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/agent-assignment-service.test.ts lib/services/task-service-write.test.ts lib/mcp/server.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): working-now state with a heartbeat`.

**Acceptance:** a session's work appears as live the moment it starts, stays live while it makes calls about the task, and stops showing after 30 quiet minutes, on stop, on completion or when the session ends.

---

### Task 5: Session sweep job

**Files:**
- Create: `lib/agent-session-sweep.ts`, `lib/agent-session-sweep.test.ts`
- Create: `lib/worker/handlers/agent-session-sweep.ts`, `lib/worker/handlers/agent-session-sweep.test.ts`
- Modify: `lib/worker/job-types.ts`, `lib/worker/boss.ts`, `lib/worker/job-types.test.ts`

**Interfaces:**
- Consumes: Task 1 columns, indexes and limits.
- Produces:
  ```ts
  // lib/agent-session-sweep.ts
  export type SweepStats = { ended: number; purged: number; batches: number };
  export function endIdleSessions(now: Date): Promise<number>;    // batches; also clears working on their assignee rows
  export function purgeWritelessSessions(now: Date): Promise<number>; // batches
  export function sweepAgentSessions(now?: Date): Promise<SweepStats>;
  ```
  - `endIdleSessions`: `update agent set ended_at = now, updated_at = now where id in (select id from agent where kind = 'session' and ended_at is null and last_seen_at < now - SESSION_IDLE_END_MS limit SESSION_SWEEP_BATCH) returning id`. Then clear `working_since` / `note` on `task_agent_assignee` rows of those ids. Repeat while a full batch comes back, up to `SESSION_SWEEP_MAX_BATCHES`.
  - `purgeWritelessSessions`: `delete from agent where id in (select id from agent where kind = 'session' and first_write_at is null and coalesce(ended_at, last_seen_at) < now - SESSION_PURGE_AFTER_MS limit SESSION_SWEEP_BATCH)`, in batches like above.
  - `JOB_NAMES.AGENT_SESSION_SWEEP = "agents.session-sweep"`. Registered in `boss.ts` like `TRASH_AUTO_PURGE`: a handler, `boss.schedule(JOB_NAMES.AGENT_SESSION_SWEEP, SESSION_SWEEP_CRON, {})` and one run on worker boot. The handler logs one line `[agent-session-sweep] done` with the stats.
- [ ] **Step 1: Write the failing tests.**
  - `agent-session-sweep.test.ts` (db mock in the `trash-auto-purge.test.ts` style):
    - `"ends sessions idle past 8 hours and clears their working rows"`.
    - `"purges only write-less sessions"` (the WHERE spy holds `isNull(agent.firstWriteAt)` and `eq(agent.kind, "session")`).
    - `"never touches named agents"`.
    - `"stops after a short batch"`, `"stops at 20 batches"`.
  - Handler test: `"returns the stats and logs one line"`.
  - `job-types.test.ts`: `"registers agents.session-sweep on SESSION_SWEEP_CRON"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/agent-session-sweep.test.ts lib/worker`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib/worker lib/agent-session-sweep.test.ts && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): sweep idle and empty agent sessions`.

**Acceptance:** thousands of daily sessions end within 15 minutes of passing the idle limit, and the ones that never wrote disappear a day later, while every session that wrote keeps its row.

---

### Task 6: Read models (Agents overview, `via` in app readers)

**Files:**
- Create: `lib/services/agents-overview.ts`, `lib/services/agents-overview.test.ts`
- Modify: `app/actions/task.ts` (`getTaskActivity`), `app/actions/space-activity.ts`, `app/actions/workspace-overview.ts` (recent activity), `app/api/me/notifications/route.ts`
- Modify: `app/actions/task-activity-agent.test.ts`

**Interfaces:**
- Consumes: Task 1 tables and limits; `getAccessibleSpaceIds`; `notDeleted`, `effectiveTaskSpaceId`.
- Produces (`lib/services/agents-overview.ts`, server-only):
  ```ts
  export type OverviewTask = { taskId: string; seqNumber: number; title: string; spaceId: string; spaceName: string; status: { name: string; color: string; type: string } | null; priority: string; dueDateEnd: string | null };
  export type OverviewAgentRef = { agentId: string; name: string; session: boolean; via: string | null; label: string | null; ended: boolean };
  export type OverviewWorking = OverviewTask & OverviewAgentRef & { ownerUserId: string; since: string; lastSeenAt: string; note: string | null };
  export type OverviewAssigned = OverviewTask & { ownerUserId: string; agents: OverviewAgentRef[]; workingNow: boolean };
  export type OverviewDone = OverviewTask & OverviewAgentRef & { ownerUserId: string; doneAt: string };
  export type OverviewOwner = { userId: string; name: string | null; image: string | null; isMe: boolean };
  export type AgentsOverview = { owners: OverviewOwner[]; working: OverviewWorking[]; assigned: OverviewAssigned[]; done: OverviewDone[] };
  export function getAgentsOverview(viewerUserId: string, workspaceId: string, now?: Date): Promise<AgentsOverview>;
  ```
  - `spaceIds = getAccessibleSpaceIds(viewerUserId, workspaceId)`. When it is empty, run no task query and return empty lists.
  - Every task query: `task.workspaceId = ws`, `effectiveTaskSpaceId` in `spaceIds`, `notDeleted()`, `task.isArchived = false`, and the task's status not CLOSED (except Done).
  - Working: `task_agent_assignee` rows with `workingSince` not null and `lastSeenAt >= now - WORK_LIVE_MS`, joined to `agent` with session `endedAt` null. `ownerUserId` = `agent.ownerUserId`. Ordered by `since desc`, cap 200.
  - Assigned: open tasks with at least one assignee row, `agents` = all of them (`ended` per `endedAt` or `isSessionIdle`). `ownerUserId` = the owner of the first non-ended agent, else the first agent. `workingNow` = any live working row. Ordered by the latest assignment, cap 200.
  - Done: Ruling 16 (`event_type = 'status_changed'`, `agent_id` not null, `created_at >= now - 7 days`, `meta->>'to' = task.status_id`, current status CLOSED, the latest row per task). `ownerUserId` = `activity_log.user_id`. Cap 100.
  - Owners: the distinct owner ids from the three lists, with name and image (one select), the viewer first (`isMe`), then by name.
- App readers: each existing `agent` left join gains `.leftJoin(parentAgent, eq(agent.parentAgentId, parentAgent.id))` with `parentAgent = alias(agent, "parent_agent")`. Payloads add `agentVia: string | null` (task activity; `TaskActivityEntry`) or `actorAgentVia: string | null` (space activity, overview, `/api/me/notifications`), computed with `authorDisplay(...).via`. No new select.

- [ ] **Step 1: Write the failing tests.**
  - `agents-overview.test.ts`:
    - `"returns only tasks in projects the viewer can access"` (`getAccessibleSpaceIds` called with the viewer; the `inArray` spy gets exactly those ids).
    - `"no accessible projects: no task queries"`.
    - `"working leaves out ended sessions and work older than 30 minutes"`.
    - `"assigned keeps ended sessions, marked ended"`.
    - `"done keeps only agent status changes in the last 7 days whose target is the current closed status"`.
    - `"groups: the viewer's own owner entry comes first with isMe"`.
    - `"via names the named agent for its sessions"`.
  - `task-activity-agent.test.ts`: `"session rows carry agentVia when started on an agent token"`, `"personal-token sessions have agentVia null"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/agents-overview.test.ts app/actions/task-activity-agent.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agents overview and session names in feeds`.

**Acceptance:** one call returns everything the Agents page shows, only from projects the viewer can open, and every feed payload names a session's named agent.

---

### Task 7 (UI): Agents page + sidebar item

**Files:**
- Create: `app/(app)/[workspaceId]/agents/page.tsx`
- Create: `components/agents/agents-view.tsx`, `components/agents/owner-group.tsx`, `components/agents/agent-task-row.tsx`
- Modify: `components/workspace/workspace-shell.tsx`

**Interfaces:**
- Consumes: `getAgentsOverview` and its types (Task 6); `AgentBadge`, `UserAvatar`; the relative-time helper used by the activity feed.
- Produces:
  - Page:
    - Signed out → `/login`. MCP off → `notFound()`. GUEST or not ACTIVE → `redirect(\`/${workspaceId}\`)`.
    - Calls `getAgentsOverview(session.user.id, workspaceId)` and renders `AgentsView`.
    - `metadata = { title: "Agents" }`.
  - Sidebar: `{ href: \`/${ws}/agents\`, label: "Agents", icon: <RobotIcon weight="fill" /> }` right after "My Tasks", when `mcpEnabled && role !== "GUEST"`.
  - `AgentsView({ workspaceId, overview })`:
    - Header "Agents", muted line "What agents are working on, what is assigned to them and what they finished. Agents register themselves when they connect. Only projects you can open are shown."
    - Filter `Select`: "Everyone" (default) / "Only mine" (keeps rows whose `ownerUserId` is the viewer).
    - The three sections in order. Within each, one `OwnerGroup` per owner with rows: header avatar + "Your agents" or "<name>'s agents" ("Deleted User's agents" for a missing name), and a count.
    - `AgentTaskRow`:
      - `#seq` + title, linked to `/${ws}/task/${taskId}`. Project name, status pill.
      - The agent: name, `AgentBadge`, muted "via <via>" when set, the label in muted italics. Assigned rows list each agent; ended ones get the "Ended" badge, muted.
      - Working: `bg-success` dot, "since <relative>", the note on a second muted line (truncated to one line). Assigned rows show a "Working now" success badge when `workingNow`. Done: "done <relative>".
    - Empty states: "No agent is working right now.", "No open tasks are assigned to agents.", "Agents haven't finished any tasks in the last 7 days."
    - A `useEffect` interval of 60 000 ms calls `router.refresh()` while `document.visibilityState === "visible"`.
- [ ] **Step 1: Build** the page, components and sidebar item.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 3: Manual check** (BrowserOS neo, local instance `pnpm db:local` + `pnpm dev`, two Claude Code sessions with personal tokens of two users):
  - Each session creates a task and calls `start_work`. Both appear under "Working now", grouped "Your agents" and "<other>'s agents", without a reload.
  - `start_session` with a name renames the row. `end_session` → the row leaves Working now, and the task stays under Assigned with "Ended".
  - Set one row's `last_seen_at` back 31 minutes in the DB → after the 60 s refresh it leaves Working now.
  - `complete_task` → the task appears under Done.
  - As a member without access to the other user's project: those rows are absent.
  - "Only mine"; dark mode; narrow width. A GUEST sees no item and is redirected.
- [ ] **Step 4: Commit** `feat(agents): Agents page`.

**Acceptance:** card item 1. A person sees, by owner, which tasks agents work on now, which are assigned to agents and what agents finished, within their own access.

---

### Task 8 (UI): Task surfaces (chips, agents block, feed labels, author `via`)

**Files:**
- Create: `components/common/agent-assignee-chips.tsx`
- Modify: `components/common/author-name.tsx` (`via`)
- Modify: `components/task/task-detail-panel.tsx` (the "Agents" block under Assignees)
- Modify: `components/task/task-activity-feed.tsx` (labels; pass `agentVia`), `components/space/space-activity-feed.tsx`, `components/workspace-overview/recent-activity-feed.tsx`, `components/notifications/notification-panel.tsx`, `app/(app)/[workspaceId]/notifications/page.tsx` (pass `actorAgentVia`)
- Modify: `app/(app)/[workspaceId]/[spaceId]/list/[listId]/page.tsx` (`loadAgentAssigneesByTask` after the existing selects), `.../_components/list-view.tsx`, `.../_components/board-view.tsx`, `components/task/task-list-row.tsx`
- Modify: `app/actions/sprint.ts` (sprint list loader adds `agentAssignees`, loaded last), `components/sprint/sprint-list-view.tsx`

**Interfaces:**
- Consumes: `loadAgentAssigneesByTask`, `AgentAssigneeView`, `removeAgentAssigneeAction` (Task 3); `agentAssignees` on the task detail (Task 3, with `working` from Task 4); `AuthorDisplay.via` (Task 1); `agentVia` / `actorAgentVia` (Task 6).
- Produces:
  - `AgentAssigneeChips({ agents: Pick<AgentAssigneeView, "agentId" | "name" | "ended" | "working">[], max?: number })`: initials avatars with a `RobotIcon` corner mark (non-ended first, ended at 50% opacity), a small `bg-success` dot on live working, then "+N". A `Tooltip` lists names with "working" / "ended". Rendered after the people avatars in List rows, Board cards and Sprint list rows (`max` 2).
  - `AuthorName`: when `display.via` is set, the muted line reads "via <via> · for <onBehalfOf>". Otherwise unchanged.
  - Detail panel "Agents" block (shown when `agentAssignees.length > 0`). One line per agent: avatar, name, `AgentBadge`, muted "via …" and "for <owner>", then the label.
    - Live work: "Working now · since <relative>", with the note below.
    - Ended: the "Ended" badge.
    - With Edit: a remove `Button` (ghost, `XIcon`, tooltip "Remove from task") calling `removeAgentAssigneeAction`, toasting `res.error`, then reloading.
  - Feed labels:
    - `agent_assignee_added` → "took this task".
    - `agent_assignee_removed` → "stepped off this task" for an agent actor; "removed <agent_name> from this task" for a person.
    - `agent_work_started` → "started working on this", plus the note in quotes when present.
    - `agent_work_stopped` → "stopped working on this" (`reason: "completed"` → "finished working on this").
- [ ] **Step 1: Build** the chips and `AuthorName` first, then the panel block, feed labels, list/board/sprint loaders and rows.
- [ ] **Step 2: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS, with the `app/actions/sprint*` and list tests unchanged.
- [ ] **Step 3: Manual check** (BrowserOS neo, local instance, a Claude Code session):
  - The session creates a task. The List row, Board card, Sprint list row and task panel show its chip.
  - `start_work` → green dot and "Working now". `stop_work` → the dot goes away.
  - A person with Edit removes the agent and the feed says "removed … from this task" under the person's name.
  - A comment from a session on a named agent's token shows "via <agent> · for <owner>".
  - A View-only member sees no remove button. Dark mode and narrow width.
- [ ] **Step 4: Commit** `feat(agents): agent assignees and working-now on task views`.

**Acceptance:** card item 3. Anyone viewing a task, list, board or sprint list sees which agent session is on it and whether it is working now.

---

### Task 9: Docs and CLAUDE.md

**Files:**
- Modify: `docs/agents.md`, `docs/mcp.md`, `docs/mcp-user-guide.md`, `docs/permission-model.md`
- `CLAUDE.md`: the lead applies the block below. The implementer doesn't edit CLAUDE.md.

**Content:**
- `docs/agents.md`:
  - Status 0.11.0.
  - New first section "Sessions: self-registered agents" (Rulings 1–10).
  - "Named agents" for the 0.10.0 content (Ruling 18).
  - "Agent assignees and working now" (11–14).
  - "Agents page" (15–17).
  - "Scale and disposal" (9, 20).
  - The data model rows for the new `agent` columns, `task_agent_assignee`, migration 0045 and its two non-additive statements.
  - The reserved meta key (19).
  - Replace every "agents can't be assigned" statement, and update the tests table.
- `docs/mcp.md`: new "## 14. Agent sessions (0.11.0)":
  - The `Mcp-Session-Id` flow, the signed connection id, lazy creation, `DELETE`.
  - `actor.session` versus `actor.agent`.
  - The six new tools, `assignSelf`, the heartbeat.
  - Tool count 32.
  - `get_task` additions (`agentAssignees`, comment `session` / `via`).
  - Update the §5.1 tool list and §3 Endpoint (`DELETE` now ends a session; `GET` stays 405).
- `docs/mcp-user-guide.md`: "## Agent sessions", for Claude Code users:
  - Every connection becomes an agent session automatically; nothing to set up.
  - Name it with `start_session` (example prompt).
  - Call `start_work` / `stop_work`; `complete_task` ends work.
  - Pick up again with `list_agent_tasks`.
  - Writes through a personal token now show as the session, with "for <you>".
- `docs/permission-model.md`:
  - Section 2 row "Remove an agent from a task | Edit on the project".
  - "See the Agents page | yes | yes | yes | no".
  - Section 9a: a session's access equals its token's; `actor.session` is identity only; the Agents page filters by the viewer's access.

**Proposed CLAUDE.md block** (the lead replaces the "What" bullet of "### Agents as Authors" with the first bullet below and appends the rest):

```markdown
- **What:** two kinds of `agent` rows (`db/schema/agent.ts`), never Better Auth users. **Sessions** (`kind = 'session'`, the default): every MCP connection registers itself — the route signs an `Mcp-Session-Id` on `initialize` and `withConnectionSession` (`lib/agent-sessions.ts`) maps (token, connection) to a session row on the first `tools/call`. Disposable, unlisted, renamed with `start_session`, ended by `end_session`, `DELETE /api/mcp`, or 8 h idle; the `agents.session-sweep` job ends idle ones and deletes sessions that never wrote (`first_write_at` null). **Named agents** (`kind = 'agent'`, 0.10.0): admin-managed bots with grants in Settings → Agents; every named-agent query adds `eq(agent.kind, "agent")`.
- **Identity vs access:** `actor.session` is identity only; access stays `actor.userId` capped by `actor.agent` grants. `actorAgentId(actor)` returns the session first, so all authorship stamps record it. Readers add a `parent_agent` alias join for "via <named agent>".
- **Assignment and working now:** `task_agent_assignee` (separate from people-only `task_assignee`), logic in `lib/services/agent-assignment-service.ts`. Agents assign themselves (`create_task` default, `start_work`, `assign_agent`); people only remove (Edit). Working = `working_since` set + `last_seen_at` within 30 min + session not ended; any agent call naming a `taskId` touches it. Not the time-tracking timer. Never put another agent's id under `meta.agentId` (it is lifted into `activity_log.agent_id`); use `targetAgentId`.
- **Agents page:** `/[workspaceId]/agents` (sidebar after My Tasks; MCP on, non-guests), `getAgentsOverview` (`lib/services/agents-overview.ts`), grouped by owner, always limited to the viewer's accessible projects. No page lists sessions.
```

- [ ] **Step 1: Write** the doc changes, checking every name, message, constant and path against the merged code of Tasks 1–6.
- [ ] **Step 2: Check.** Run in Docker: `pnpm docs:check`. Expected: PASS.
- [ ] **Step 3: Commit** `docs(agents): agent sessions, assignment and the Agents page`.

**Acceptance:** every Ruling appears in `docs/agents.md` or `docs/mcp.md`, and the CLAUDE.md block is in the task output for the lead.

---

### Task 10: Release 0.11.0

**Files:** `package.json`, `CHANGELOG.md`, `README.md` (generated block via `pnpm docs:sync`)

- [ ] **Step 1:** Confirm `v0.10.0` is tagged and this branch is rebased on `main`; `package.json` reads `0.10.0`.
- [ ] **Step 2:** Set `"version": "0.11.0"`. Add `## [0.11.0] - <release day, YYYY-MM-DD>` to `CHANGELOG.md`:
  - `### Added`:
    - Agent sessions: every MCP connection (Claude Code and other clients that keep their MCP session) registers itself as a disposable agent with no setup, and its comments, changes and tasks show under its own name with an Agent badge and "for <you>". Sessions can be named (`start_session`) and ended (`end_session`), and end by themselves after 8 idle hours.
    - Tasks an agent creates are assigned to it, and agents can take or leave tasks (`assign_agent`, `start_work`, `stop_work`, `list_agent_tasks`).
    - Agent assignees and "Working now" show on the task, List, Board and Sprint views.
    - A new Agents page after My Tasks shows, by person, what agents are working on now, what is assigned to them and what they finished in the last 7 days.
  - `### Changed`: writes made through a personal API token by a client that keeps its MCP session now show as an agent session acting for you, instead of under your own name. The MCP endpoint accepts `DELETE` to end a session.
  - `### Upgrade notes`: migration `0045_agents_view_and_sessions` adds a table, eight nullable or defaulted columns on `agent` and new indexes. It makes `agent.workspace_id` nullable and rebuilds the agent name index as a partial index. It runs automatically on start and needs no manual step. A new background job, `agents.session-sweep`, runs every 15 minutes.
- [ ] **Step 3:** Run in Docker: `pnpm docs:sync && pnpm docs:check && pnpm typecheck && pnpm lint:tokens && pnpm test`, then `pnpm build` with the build env vars. Expected: all PASS.
- [ ] **Step 4: Commit** `Kanbanica 0.11.0` (version, changelog and README block in one commit). Open the PR to `main`; after the merge, block on `timeout 170 gh run watch <id> || echo still running` until `release.yml` tags `v0.11.0`.

**Acceptance:** CI is green on `main`; the tag `v0.11.0` and the GitHub Release exist with the changelog section as the body.
