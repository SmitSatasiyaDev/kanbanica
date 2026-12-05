# Task 6 report: read models (Agents overview, `via` in app readers)

Status: DONE. Commit 3fab2de on branch worktree-agent-aacbcf13b14881668 (base 54baaba). Not pushed.

## What changed

- `lib/services/agents-overview.ts` (new): `getAgentsOverview(viewerUserId, workspaceId, now?)` with the exact types from the brief.
  - `spaceIds = getAccessibleSpaceIds(viewer, ws)`; empty gives empty lists and zero db selects.
  - Every task read ANDs: `task.workspace_id`, `inArray(effectiveTaskSpaceId, spaceIds)` (covers tasks with no list), `notDeleted()`, `task.is_archived = false`. Working and assigned also skip CLOSED statuses (a null status counts as open). Done requires a CLOSED status.
  - Working: `task_agent_assignee` with `working_since` set, `last_seen_at >= now - WORK_LIVE_MS`, agent `ended_at is null`, ordered by `working_since desc`, limit 200. Uses `task_agent_assignee_working_idx`.
  - Assigned: one grouped task query (`max(created_at)` desc, limit 200), then one select for those tasks' agents (limit 2000 rows as a safety bound). `ended` = `endedAt` or `isSessionIdle`. `workingNow` = a live, unended working claim. Owner = first unended agent's owner, else the first agent's.
  - Done (Ruling 16): `status_changed`, `agent_id is not null`, last 7 days, `meta->>'to' = task.status_id`, current status CLOSED, and `not exists` a later `status_changed` row of any author. Limit 100, JS dedupe by task as a tie guard. Uses `activity_log_agent_status_idx`.
  - Owners: one select over the distinct ids, viewer first (`isMe`), then by name, null names last. An owner whose account is gone still gets an entry with `name: null`.
  - Working, assigned tasks and done run in parallel; the assigned agents and owners selects follow.
- `app/actions/task.ts` `getTaskActivity`: left join `parentAgent = alias(agent, "parent_agent")`; `TaskActivityEntry.agentVia`.
- `app/actions/space-activity.ts`, `app/actions/workspace-overview.ts` (Recent Activity), `app/api/me/notifications/route.ts`: same join; payloads gain `actorAgentVia`. The raw parent columns are stripped from payloads. `authorDisplay(...).via` computes it, so a deleted named agent reads "Deleted agent".
- Memory note `project-testing-drizzle-where-clauses.md` (committed with `git add -f`; the folder is gitignored).

## Tests (written first)

- Red watched: `agents-overview.test.ts` failed on the missing module; the four reader suites failed with 7 failures before the code (`agentVia`/`actorAgentVia` undefined, no `parent_agent` join).
- `lib/services/agents-overview.test.ts`: 22 tests, including all seven brief names. The db mock ignores WHERE, so guards are asserted by spying `and`/`inArray` and rendering each `and()` with `PgDialect` (`.sql` and `.params`): project scope ids (and `sp-private` absent), `deleted_at is null`, `is_archived`, workspace id, the 30-minute and 7-day windows, `ended_at is null`, CLOSED handling, the `meta->>'to'` match, `not exists`, the 200/200/100 limits.
- `app/actions/task-activity-agent.test.ts`: the two brief tests plus "deleted named agent reads via Deleted agent".
- New: `app/actions/space-activity-agent.test.ts`, `app/actions/workspace-overview-agent.test.ts` (neither reader had tests), and a `actorAgentVia` test plus a `parent_agent` join check in `app/api/me/notifications/route.test.ts`.

## Verification (Docker, node:26-bookworm-slim, pnpm 12.15.0)

- `pnpm test`: 164 files, 2382 tests, all pass.
- `pnpm typecheck`: clean.
- `pnpm exec biome check` on touched files: no new findings except the known `useImportsFirst` pattern that every vi.mock-style test in the repo has. Remaining format and lint findings in `task.ts`, `space-activity.ts` and `workspace-overview.ts` are on lines I did not touch.
- Real SQL check on a throwaway `postgres:16` (migrations 0000-0045 applied with `scripts/migrate.ts`, seeded with raw SQL, then the temp test and files deleted). As a MEMBER viewer: the private project's task is absent from every list; as OWNER it appears. Working showed only the live row (the 2-hour-stale claim, the ended session and the trashed task were out). Done showed only the task closed by an agent into its current status (trashed, closed-then-reclosed-by-a-human, 10 days old and status-mismatch rows were out). A task with no list but a `space_id` is found through `effectiveTaskSpaceId`. The group-by on `task.id, space.id, list_status.id` and the `not exists` alias both run.
- `EXPLAIN` with seq scans off: the working predicate uses `task_agent_assignee_working_idx`, the done predicate uses `activity_log_agent_status_idx`.
- Cleanup: Postgres container and network removed, temp files deleted, test containers ran with `--rm`. The `kanbanica_node_modules` volume is kept.

## Concerns for the lead

- The brief's Done query keeps the latest agent row per task. I added the `not exists` (later status change of any author) so a human re-close does not show as agent work, as Ruling 16 says. Drop it if you want the looser reading.
- I did not filter `list.is_archived`, per the brief's list of conditions. Space-activity and workspace-overview do. Say if the Agents page should hide tasks in archived lists.
- The assigned query scans every `task_agent_assignee` row of the workspace (index `workspace_id`) before grouping and capping. Fine for thousands of rows; a workspace with hundreds of thousands of stale assignments would want a narrower predicate later.
- Task 8 consumers: `TaskActivityEntry.agentVia`, `SpaceActivityEntry.actorAgentVia`, the Recent Activity `actorAgentVia` and the inbox `actorAgentVia` are new fields. Nothing renders them yet.
- Project map line to add: `lib/services/agents-overview.ts` is the Agents page read model (`getAgentsOverview`: working now, assigned, done by agents, owners; every read scoped by `getAccessibleSpaceIds` and `notDeleted()`).
- Per instruction there is no Co-Authored-By or "Generated with" line in the commit.

## Review fix round: `fix(agents): bound the agents overview and hide archived lists`

Merged `feat/agents-view-and-sessions` (501be6e, fast-forward) first. Only `lib/services/agents-overview.ts` and its test changed. The index `task_agent_assignee_workspace_created_idx` is not in that branch yet (the Task 2 fixer is adding it); the query is written for it and runs without it.

1. `loadAssignedTasks`: no group-by. It reads the newest 2000 `task_agent_assignee` rows through the task scope, `order by created_at desc, task.id desc limit 2000`, then dedupes by task in JS (first appearance) down to 200.
2. `attachAgents`: the global 2000-row limit is gone. A `QueryBuilder` subquery `ranked` computes `row_number() over (partition by task_id order by (agent.ended_at is null) desc, created_at desc, id desc)`; the outer query keeps `rn <= 20` (`MAX_AGENTS_PER_TASK`). Every task keeps at least one row, live agents first. `lead` and `workingNow` are computed over the kept rows.
3. `taskScope` adds `or(isNull(list.id), eq(list.isArchived, false))`, so working, assigned and done all hide archived lists and keep list-less tasks.
4. `desc(task.id)` tie-break added (see 1).
"Done excludes a later human re-close" is unchanged.

Tests (red first: 5 new or changed failed, then green): rendered `order by` and limit for the assigned scan, dedupe to 200 from 500 rows, the rendered window SQL (partition, live-first order, `rn <= 20`, no outer limit), a task with more than 20 agents that keeps its live agent and `workingNow`, and the archived-list assertion on all three where clauses.

Verification (Docker): `pnpm test` 167 files, 2477 tests pass; `pnpm typecheck` clean; `biome format` clean on both files. Real Postgres 16 with migrations applied: a task with 25 ended agents and 1 live one returned 20 agents including the live one, `workingNow` true and the live agent's owner; a task in an archived list was hidden and a task with no list was shown. Throwaway container, network and temp files removed.
