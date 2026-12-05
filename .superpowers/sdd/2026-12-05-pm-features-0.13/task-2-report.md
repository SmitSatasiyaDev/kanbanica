# Task 2 report: task service writes (0.13.0)

Branch `wt-13-task2` from `feat/pm-agent-workflow`.

## Changes
- `lib/services/task-service.ts`
  - `setTaskStatus`: the `newStatus` select also reads `role`. When the status really changed and the role is `waiting_on_owner`, one `taskAssignee.userId` select runs after the watcher select. `waitingIds` = assignees plus `actor.userId` for non-web actors. One `createNotifications({ triggerType: "waiting_on_you", includeActorUser: actor.source !== "web", actorAgentId, ... })` call. The watcher fan-out drops `waitingIds`.
  - The returned `status` is still `{ id, name, type }` (the select's `role` is not leaked into the `set_task_status` / `complete_task` MCP output).
  - `waitingActorName(actor)` exported (Ruling 6 name rule).
  - `CreateTaskInput.notify?` and `CreateSubtaskInput.notify?` (default true). `false` skips `task_assigned`, `task_created` (and its `spaceRecipientUserIds` lookup) and `mention_description`. Activity row, refresh and assignments unchanged.
  - `listMyTasks(actor, { statusRoles })`: a non-empty list filters `listStatus.role IN (...)` and replaces the not-CLOSED default; an empty list behaves as absent. `MyTask.status.role: StatusRole | null`, read through a new `statusRole` select field.
- `app/actions/task.ts` (`bulkUpdateStatus` only): `statusRow` reads `role`. For `waiting_on_owner` and `changed.length > 0`, one `(taskId, userId)` select from `taskAssignee` after the watcher select. A second `createBulkNotifications` call with `waiting_on_you` and the Ruling 6 bulk titles (skipped when no task has an assignee). Each task's status-changed recipients drop that task's assignees.
- `lib/services/agent-assignment-service.ts` and its test (outside the brief's file list): `listAgentTasks` returns `MyTask & { working }`, so making `MyTask.status.role` required broke typecheck there. It now selects `statusRole` and maps `status.role`; the one exact-shape test expects `role: null`.

## Interfaces for later tasks
- `CreateTaskInput.notify?: boolean`, `CreateSubtaskInput.notify?: boolean`
- `listMyTasks(actor, opts & { statusRoles?: StatusRole[] })`
- `MyTask.status.role: StatusRole | null` (also on `listAgentTasks` items)
- `export function waitingActorName(actor: Actor): string`
- Task 6 note: `set_task_status` output shape is unchanged (`status` has no `role`). Wire `notify` through the `create_task` and `create_subtask` tools and `statusRoles` through `list_my_tasks`.

## Verification (Docker, node:26, worktree mounted)
- RED: first run of the three new/changed test files: 15 failed (feature missing), 192 passed.
- GREEN: `pnpm vitest run lib/services app/actions`: 55 files, 1294 tests pass. `task-bulk-scope`, `task-scope`, `sprint-scope` unchanged and passing.
- Full: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 195 files / 3347 tests pass.
- Biome on touched files: no new findings in my lines (formatting fixed). Remaining findings are pre-existing (`useImportsFirst` after `vi.mock`, `useDestructuring`, `noAwaitInLoops`, `noUnnecessaryConditions` at the old `description ?? null`). The new `task-bulk-waiting.test.ts` carries the same `useImportsFirst` finding as its sibling `task-bulk-scope.test.ts`, by the same mock-then-import pattern.
- No migration, no schema change.

## Notes
- A coordinator message offered a remote build host for test runs. I did not use it: the repo rules say to run in local Docker, and sending the worktree to another machine was not something the user asked for. Local Docker was fast enough.
- No `preflight.md` appeared in the workspace while I worked.
