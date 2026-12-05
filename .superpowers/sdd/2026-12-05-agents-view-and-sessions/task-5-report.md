# Task 5 report: session sweep job

Status: DONE_WITH_CONCERNS. Commit a797e85 on branch worktree-agent-a9c2584304309eae6 (base 54baaba). Not pushed.

## What changed

- `lib/agent-session-sweep.ts`: `endIdleSessions(now)`, `purgeWritelessSessions(now)`, `sweepAgentSessions(now?)`, `SweepStats`. Batches of `SESSION_SWEEP_BATCH`, at most `SESSION_SWEEP_MAX_BATCHES`, stop on a short batch.
  - End step: one transaction per batch. `update agent set ended_at, updated_at where id in (select ... kind = 'session' and ended_at is null and last_seen_at < now - 8h limit 5000) returning id`, then `working_since = null, note = null, updated_at` on `task_agent_assignee` for those ids. Assignment rows stay.
  - Purge step: `delete from agent where id in (select ... kind = 'session' and first_write_at is null and coalesce(ended_at, last_seen_at) < now - 24h and not exists (task_agent_assignee row) limit 5000)`.
  - `batches` in the stats = `ceil(ended / 5000) + ceil(purged / 5000)` (exact, since every batch but the last is full).
- `lib/worker/handlers/agent-session-sweep.ts`: `handleAgentSessionSweep`, logs `[agent-session-sweep] done` plus the stats. Returns void (the pg-boss handler type is `Promise<void>`); a sweep error propagates so pg-boss marks the run failed.
- `lib/worker/job-types.ts`: `JOB_NAMES.AGENT_SESSION_SWEEP = "agents.session-sweep"` and its payload type.
- `lib/worker/ensure-queues.ts`: queue options (exclusive, 900 s expiry, no retry), same as trash purge.
- `lib/worker/job-descriptions.ts`: plain-language line for Orbit → Queues.
- `lib/worker/boss.ts`: handler registered, `boss.schedule(..., SESSION_SWEEP_CRON, {})`, one `boss.send` on worker boot.
- Not touched: `lib/agent-limits.ts` (Task 1 already has every constant), schema, docs (Task 9).

## Tests (written first; red run had 3 failing files, then green)

- `lib/agent-session-sweep.test.ts` (13): renders the real Drizzle WHERE through `PgDialect` (the db mock builds real connection-less subqueries) and asserts SQL and bound params. Covers the brief's five names, plus: assignee rows untouched when nothing ended, assignment guard on the purge, no bound `Date` params, sweep order and totals, zero case, default `now`.
- `lib/worker/handlers/agent-session-sweep.test.ts` (2): logs one line with the stats; a failure propagates. The brief's name "returns the stats" is "logs one line with the stats" because the handler type is void.
- `lib/worker/job-types.test.ts` (+3): name, queue and description, schedule on `SESSION_SWEEP_CRON` with handler registration, boot-time run.

## Verification (Docker, node:26-bookworm-slim, pnpm 12.15.0)

- `pnpm vitest run lib/agent-session-sweep.test.ts lib/worker`: 9 files, 84 tests pass.
- `pnpm typecheck`: clean.
- `pnpm test` (full): 2372 tests pass.
- `biome format` applied to my four new files. `biome check` still reports advisory findings of the kinds already present in neighbors (`useUnicodeRegex`, `noIncrementDecrement`, `noAwaitInLoops`, `useImportsFirst` after `vi.mock`). None are new categories.

## Real Postgres check (throwaway postgres:16, removed afterwards)

Applied all migrations with `scripts/migrate.ts`, then loaded 120,000 sessions (100,000 write-less, 20,000 that wrote), 500,000 tasks, 1M comments, 2M activity_log rows, 1M notifications, 20,000 assignees, plus one named agent. Ran the real functions.

- Found and fixed a bug the mocked test could not see: binding a `Date` in `coalesce(...) < $2` makes postgres-js throw `ERR_INVALID_ARG_TYPE`. The cutoff is now bound as an ISO string and the test asserts no `Date` param.
- Purge: 100,000 write-less sessions deleted in 20 batches in about 1.0 s. Sessions that wrote (20,000) and the named agent survived. A write-less session with an assignment survived.
- End: 12,000 idle sessions ended in 0.27 s. A session seen 1 hour ago stayed live. The idle session's `working_since` and `note` were cleared and the row stayed; a fresh session's working row was untouched.
- A run with nothing to do takes 13 ms.

## Concern: the purge does not check comment, activity_log, notification and task

You asked that deleting never removes a session that any comment, activity_log, notification, `task.reporter_agent_id` or assignee row points at. I guard the assignee table (indexed; the FK would silently cascade) and rely on `first_write_at is null` for the other four, which is Ruling 9 and Review Focus 3.

I built the four-table guard first (`not exists` on `comment.agent_id`, `activity_log.agent_id`, `notification.actor_agent_id`, `task.reporter_agent_id`) and measured it. None of those columns has an index, so Postgres reads each table in full on every run, even when nothing is purgeable:

| Case (4.5M history rows) | With the four-table guard | Without |
|---|---|---|
| 100,000-row purge | 9.8 s | 1.0 s |
| Run with nothing to purge | 467 ms (four seq scans) | 13 ms |

This runs every 15 minutes. At the scale this feature targets, a seq scan of `activity_log` every 15 minutes is a real cost, and the guard only defends against a bug where a write path forgets to set `first_write_at`.

What breaks if the invariant is ever violated: a session row is deleted and its comments show no author name, badge or "for <owner>". It is silent and not recoverable.

Options for you:
1. Keep it as is (current commit).
2. Add partial indexes on the four columns (`... where agent_id is not null`, and the same for `actor_agent_id` and `reporter_agent_id`) in Task 1's schema and migration, then add the four `notExists` guards back. They then become index probes. I have the exact code from the first draft; it is a five-line change in `purgeWritelessSessions`.

## Follow-up: hard guard restored with indexes (ruling from the coordinator)

Merged `feat/agents-view-and-sessions` first (brings reorder fix a8dc0b6). Then, in one commit `fix(agents): index session history refs and guard the purge`:

- Schema: four partial indexes, `comment_agent_id_idx`, `activity_log_agent_id_idx`, `notification_actor_agent_id_idx`, `task_reporter_agent_id_idx`, each `WHERE <col> IS NOT NULL` (`db/schema/collaboration.ts`, `notification.ts`, `task.ts`).
- Migration 0045 edited in place: deleted the SQL, snapshot and journal entry, ran `pnpm db:generate --name agents_view_and_sessions` (the snapshot diff is only the four indexes), then re-applied the ordering by hand. The file now starts `SET LOCAL lock_timeout = '5s'`, `activity_log_agent_status_idx`, the four new indexes, then `CREATE TABLE task_agent_assignee` and the agent/task_agent_assignee statements. The only diff against a8dc0b6's file is the four added lines.
- Migration test: new "indexes the four history columns right after the activity index, before any agent lock" (statement positions 2 to 5, table at 6). Watched it fail first.
- `purgeWritelessSessions` has the five-table `not exists` guard back, after `kind`, `first_write_at is null` and the age filter. Test asserts all five guards and that `first_write_at` comes before them.
- The ISO-string cutoff fix stays.

Re-measured on a fresh postgres:16 (migrated with the edited 0045; same data: 120,000 sessions, 4.5M history rows):

| Case | Unindexed four-table guard | Indexed guard (now) | No guard |
|---|---|---|---|
| Purge 100,000 write-less sessions (20 batches) | 9.8 s | 1.1 s | 1.0 s |
| Run with nothing purgeable | 467 ms | 16 to 18 ms | 13 ms |

- All five write-less sessions that history points at survive, including `r1` to `r4` that only a comment, activity row, notification or task reporter names (before the indexes were added to the guard, these four were deleted).
- Writers, the named agent and the assignee-held session survive. Ending 12,000 idle sessions took 0.2 s.
- The index builds in 0045 take a SHARE lock on `comment`, `activity_log`, `notification` and `task` (writes wait, reads do not) while they build. The partial indexes are nearly empty on a 0.10.0 database (only agent-authored rows), so the builds are short, but a very large `activity_log` still builds its two indexes in one pass each. They run first, under `lock_timeout = 5s`, as the ruling said.
- Verification: `pnpm typecheck` clean; `pnpm test` 163 files, 2374 tests pass. Containers and network removed; scratch scripts deleted.

## Other notes

- Sessions with a null `last_seen_at` are never ended (`lt(null, ...)` is not true). The idle index is on `last_seen_at`, so I kept the brief's predicate. Task 2 must set `last_seen_at` when it creates a session row.
- `agent_session_purge_idx` is on `last_seen_at`, but the purge filters on `coalesce(ended_at, last_seen_at)`, so it scans the partial index (write-less sessions only) and filters. That was fast in the test (1.0 s for 100,000 rows).
- The commit carries no attribution trailer, as you asked. The `.claude/agent-memory/anthology-implementer/` note is git-ignored, so I added it with `git add -f`.
- Containers and the test network are removed. The `kanbanica_node_modules` volume is kept.

## Worth remembering (project map line for the lead)

- `lib/agent-session-sweep.ts` + `lib/worker/handlers/agent-session-sweep.ts`: job `agents.session-sweep` (every 15 min and on worker boot) ends idle sessions and purges write-less ones.
