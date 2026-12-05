# Task 3 report: agent assignment

Status: DONE. Commit 19dd357 on branch worktree-agent-a850938c54ec5154c (base 5e3f44c). Not pushed.

## What changed

- `lib/services/agent-assignment-service.ts` (new): `assignSelf`, `insertSelfAssignment`, `removeAgentAssignee`, `loadAgentAssigneesByTask`, `listAgentTasks`, type `AgentAssigneeView`, exactly the brief's interfaces.
  - `assignSelf`: read-only, then no identity (`SESSION_UNAVAILABLE_ERROR`), then `resolveTaskContext`, then Edit via `actorSpacePermission`. Insert uses `onConflictDoNothing().returning()`; unassign uses `delete().returning()`. Logs `agent_assignee_added/removed` with `withActorSource(actor, {})` only when a row changed. Refreshes `[...taskRevalidatePaths(ctx), /ws/agents]` with `{ taskId }`, also only when something changed (no write, no refresh).
  - `removeAgentAssignee` (web): meta is `{ targetAgentId, agent_name }`, never `agentId` (Ruling 19). It goes through `withActorSource`, so web meta stays exactly that and an MCP caller would be stamped as itself.
  - `loadAgentAssigneesByTask`: no query for `[]`; one select joining `agent`, a `parent_agent` alias and the owner `user`. `ended` = session with `endedAt` or `isSessionIdle`; `live = !ended && isWorkLive(...)`. Sorted live work, then other work, then `createdAt`.
  - `listAgentTasks`: identity from `actorAgentId`; cursor kind `agent_tasks`; workspaces via `allowedWorkspaces`, projects via `actorAccessibleSpaceIds`; one joined select from `task_agent_assignee` (no pre-fetch of ids as `listMyTasks` does); `MyTask` shape plus `working` (live claim and status not CLOSED).
- `lib/services/task-service.ts`: `CreateTaskInput` / `CreateSubtaskInput` gain `assignSelf?`. When `assignSelf !== false` and `actorAgentId(actor)` is set, `insertSelfAssignment` runs inside the creating transaction right after the task insert. Refresh adds `/ws/agents` for assigned creates only (web calls keep their exact refresh arguments). `loadTaskDetail` returns `agentAssignees` from a select after all existing ones; `reporterAgent` gains `via` through a `parent_agent` join on its existing select.
- `lib/services/cursor.ts`: kind `agent_tasks` (shared shape with `my_tasks`, kept apart by kind). `lib/activity-log.ts`: event types `agent_assignee_added` / `agent_assignee_removed` (type union only).
- `app/actions/agent-assignee.ts` (new): `removeAgentAssigneeAction(taskId, agentId)`.
- `lib/mcp/server.ts`: `assign_agent`, `list_agent_tasks` (30 tools), `assignSelf` on `create_task` / `create_subtask`, `agentAssignees` on `get_task` (`working` only for live work). Descriptions are the brief's text; `create_task`/`create_subtask` descriptions gained one sentence about the default.

## Tests (written first, red then green)

Red run: 6 files, 31 failures plus the new service file failing to import. Mutation check: replacing `targetAgentId` with `agentId` fails "removing an agent keeps the target out of the actor stamp" (reverted).

- New: `lib/services/agent-assignment-service.test.ts` (42 tests, all brief names plus read-only, unassign no-op, named agent view-grant, deleted parent `via`, ordering, grouping, closed-status `working`, cursor kinds), `app/actions/agent-assignee.test.ts` (3).
- Extended: `task-service-write.test.ts` (10 new in "agent self-assignment on create"), `task-service.test.ts` (new `via` and "agent assignees" cases), `cursor.test.ts`, `server.test.ts` (assign_agent, list_agent_tasks, assignSelf pass-through, get_task agentAssignees, content notice).
- Existing tests I had to change (all forced by the new behavior, none loosened):
  - `task-service.test.ts` "finds a task by its per-workspace number" (getTask): one more empty queue entry, because `loadTaskDetail` now ends with the agent-assignee select, before getTask's own comment and attachment selects. This is the one place the "same selects in the same order" rule can't hold: the brief puts the new select inside `loadTaskDetail`, and `getTask` calls it.
  - `task-service.test.ts` "makes no agent query when reporterAgentId is null": the sentinel now sits behind the assignee select.
  - `server.test.ts`: tool count 28 to 30; `agentAssignees: []` added to the four `getTask` fixtures; `assign_agent` added to the read-only and write-marking tables.
  - `app/api/mcp/route.test.ts` (not in the brief's file list): two `toHaveLength(28)` became 30 and one title.

## Verification (Docker node:26-bookworm-slim, pnpm 12.15.0)

- `pnpm test`: 164 files, 2505 tests, all pass.
- `pnpm typecheck`: exit 0, no output.
- `pnpm exec biome check` on touched files: the findings are the repo's usual ones (`useUnicodeRegex` / `useNamedCaptureGroup` in cursor.ts, `useImportsFirst` in vi.mock tests, and `useImportType` for the `import { type X, y }` style that task-service.ts and other files use). New test file formatting was fixed by hand; no new finding of a kind the repo doesn't already carry.
- Container: ran with `--rm`; none left. `kanbanica_node_modules` kept. Other agents' containers untouched.

## Decisions to know about

1. **`loadAgentAssigneesByTask` runs for web actors on every task detail load** (one extra select). That is the point: people see agents.
2. **`CONTENT_NOTICE` extended** to cover `agentAssignees[]` (name, label, working.note): those are free text written by other agents or people, so get_task now tells the model to treat them as data. `server.test.ts` asserts it.
3. **`assignSelf` / `removeAgentAssignee` refresh only when a row changed.** The brief lists refresh as step 5 without a condition; refreshing for a no-op write adds noise on every idempotent retry. Say if you want it unconditional.
4. **`SESSION_UNAVAILABLE_ERROR` is imported from `lib/agent-sessions.ts`** into the service, which means `task-service.ts` now pulls `agent-sessions` (env, rate-limit-db, refresh) in at import. The full suite is green, so no test breaks on it, but a cleaner home for the constant is `lib/agent-limits.ts`. Not moved: it is Task 2's file.
5. **`working` in `listAgentTasks` skips the agent join**: it uses the assignee row's `last_seen_at` and the status type. Ended sessions already have `working_since` cleared by `endSessionRows`, and idle ones are past 30 minutes, so the result matches the loader.
6. Activity feed labels for the two new event types are not added (Task 8, "feed labels"). `lib/activity-descriptions.ts` and `components/space/space-activity-feed.tsx` have no entry yet; check they cope with an unknown type before Task 8 lands.
7. Docs still say 28 tools (`docs/mcp.md`, user guide): Task 9.

## Worth remembering (project map lines for the lead)

- `lib/services/agent-assignment-service.ts`: agent assignees (assign/unassign self, insert on create, web removal, `loadAgentAssigneesByTask`, `listAgentTasks`); consumed by `lib/services/task-service.ts`, `lib/mcp/server.ts`, `app/actions/agent-assignee.ts`.
- `app/actions/agent-assignee.ts`: `removeAgentAssigneeAction`, the web way to take an agent off a task.
- Memory note saved: `.claude/agent-memory/anthology-implementer/project-agent-assignment-self-only.md` (force-added).
- Project map: `.claude/memory/reference-project-map.md` could not be read ("File does not exist"), so no map file was consulted.
