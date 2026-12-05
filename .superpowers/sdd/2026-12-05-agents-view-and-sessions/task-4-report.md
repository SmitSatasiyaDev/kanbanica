# Task 4 report: Working now (start/stop work, heartbeat, close hook)

Status: DONE_WITH_CONCERNS (concerns are minor, listed at the end).

## What was implemented

- `lib/services/agent-assignment-service.ts`
  - `WORK_LIMIT_ERROR`, `WORK_NOTE_TOO_LONG_ERROR` (built from `MAX_WORKING_PER_AGENT` and `WORK_NOTE_MAX_LENGTH`; the text matches the brief word for word).
  - `startWork`: read-only, identity, note, task and Edit checks. The note is trimmed, over 280 gives `WORK_NOTE_TOO_LONG_ERROR`, blank becomes null.
    - Select order: the existing row first, then the live count (only if the row is not live).
    - Row live: update `lastSeenAt` (+ `note` only when given), `resumed: true`, no log, refresh.
    - Otherwise: count this identity's rows with `working_since is not null` and `last_seen_at >= now - 30 min`; 10 or more gives `WORK_LIMIT_ERROR`. Then upsert on (`task_id`, `agent_id`), log `agent_work_started` with `withActorSource(actor, { note })`, refresh `[task paths, /ws/agents]`.
  - `stopWork`: the same checks except Edit (any non-null permission, so View). Update sets `workingSince = null`, `note = null` where `working_since is not null`, `.returning`. Logs `agent_work_stopped` `{ reason: "stopped" }` and refreshes only when a row changed. The assignment row stays.
  - `touchWork`: no query without `actorAgentId`. Otherwise fire-and-forget `update ... set lastSeenAt = now, updatedAt = now where task, agent, working_since is not null and last_seen_at < now - 60 s`. Errors go to `console.error`, never thrown (also covers a synchronous throw).
  - `endWorkOnClose`: no-op without `actorAgentId`. Clears the working state on this identity's row, logs `agent_work_stopped` `{ reason: "completed" }`, and refreshes `/ws/agents` (workspace id comes from the returned row).
- `lib/services/task-service.ts` (`setTaskStatus`): `if (newStatus.type === "CLOSED") await endWorkOnClose(actor, taskId)` right before `revalidateTask`, after the notification block.
- `lib/mcp/server.ts`: tools `start_work` (`note: z.string().max(280).optional()`) and `stop_work`, both write and idempotent, with the exact descriptions. Results are `{ resumed }` and `{ stopped }`. The two constants are in `SAFE_ERRORS`. `define` calls `touchWork(actor, taskId)` after any non-error result whose args hold a string `taskId` (reads too). Tool count is now 32.
- `lib/activity-log.ts`: added `agent_work_started` / `agent_work_stopped` to `ActivityEventType` (needed to compile; not in the brief's file list).

No schema change: the claim columns (`working_since`, `last_seen_at`, `note`) already exist on `task_agent_assignee` from Task 1. No migration, so no `db:generate`.

## Task 5 sweep guard and the read model

- No claim table or column references a session agent beyond `task_agent_assignee.agent_id`, which the sweep's NOT EXISTS purge guard already covers. `start_work` is a write tool, so `markSessionWrite` sets `first_write_at` before it runs, and an upserted row also blocks the purge. Nothing changed in the sweep.
- `endIdleSessions` already clears `workingSince`/`note` for ended sessions, so "stops showing when the session ends" holds with no change.
- Task 6 `loadWorking` filters `working_since is not null` and `last_seen_at >= liveSince`; the claim fields written here match. No change to its query or tests.

## Decisions to check

1. `endWorkOnClose` runs whenever the resulting status is CLOSED, also when the task was already closed (`changed: false`). It sits after the `if (statusChanged)` block. This way a repeated `complete_task` still ends a claim left over from before another person closed the task. Web actors write nothing either way.
2. `startWork` on a live row refreshes the workspace (page revalidation and the broadcast) because the note can change; it logs nothing, as the brief says.
3. The 10-claim limit is a count then upsert with no lock. Parallel `start_work` calls on different tasks could overshoot by a small amount. A lock was not in the brief.

## Tests (TDD)

RED (`pnpm vitest run lib/services/agent-assignment-service.test.ts lib/services/task-service-write.test.ts lib/mcp/server.test.ts app/api/mcp/route.test.ts`, before any production code): 38 failed. They failed because `startWork`/`stopWork`/`touchWork`/`endWorkOnClose` and the tools did not exist, and the tool count was 30, not 32.

GREEN (same files, after the code): 4 files, 356/356 passing.

Test files changed:
- `lib/services/agent-assignment-service.test.ts`: the nine brief names plus boundary cases (10th allowed, note trim and 280 boundary, stopped claim is not live, no-note resume keeps the old note, named agent, read-only/no-session/unknown task, view-only stop works, web actor no-op). WHERE guards are asserted by rendering the recorded `and()` results with `PgDialect`.
- `lib/services/task-service-write.test.ts`: the two brief names plus "moving to an open status keeps its work".
- `lib/mcp/server.test.ts`: "tool count is 32", "start_work and stop_work return their results", "a successful call naming a taskId touches work; a failed call does not", plus error mapping, over-280 note refused by the schema, refused calls (read-only, attach failed, rate limited) do not touch, calls without taskId do not touch. `start_work` / `stop_work` added to the read-only table and the `WRITE_CALLS` table.
- `app/api/mcp/route.test.ts`: the two tool-count assertions are 32.

Final verification (Docker, worktree mounted):
- `pnpm vitest run lib`: 104 files, 1977 tests passed.
- `pnpm typecheck`: no errors.
- `pnpm test` (full): 170 files, 2634 tests passed. The baseline before my change was 170 files, 2595 tests passed, so the merged base was green.
- `pnpm exec biome check` on touched files: findings exist but are the repo's existing import-style and format findings. I formatted my new test code to the formatter's output; none of my added lines are flagged.

## Files changed

- `lib/services/agent-assignment-service.ts`, `lib/services/agent-assignment-service.test.ts`
- `lib/services/task-service.ts`, `lib/services/task-service-write.test.ts`
- `lib/mcp/server.ts`, `lib/mcp/server.test.ts`
- `lib/activity-log.ts`
- `app/api/mcp/route.test.ts`
- `.superpowers/sdd/2026-12-05-agents-view-and-sessions/task-4-report.md`

## Worth remembering / for the lead

- The activity feed UI has no rendering for `agent_work_started` / `agent_work_stopped` yet; check whether a later UI task (7) covers it.
- Project map line: `lib/services/agent-assignment-service.ts` also holds the working-now claim (`startWork`, `stopWork`, `touchWork`, `endWorkOnClose`); `lib/mcp/server.ts` `define` heartbeats it on any successful call with a `taskId`; `setTaskStatus` ends it on CLOSED.
- Docs: `docs/mcp.md` and `docs/agents.md` should list `start_work` / `stop_work` (32 tools); I did not edit them (outside the plan's file list).
- Housekeeping: I read the brief and plan from the main checkout's untracked `.superpowers` folder (they were not in my worktree). I changed `app/api/mcp/route.test.ts` with `sed -i` (a plain count edit).
- No containers remain. I saved a note in `.claude/agent-memory/anthology-implementer/` (git-ignored, so it is not in the commit).
