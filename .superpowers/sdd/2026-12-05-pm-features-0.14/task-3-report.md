# Task 3 report: archive and mark-duplicate services

Branch `wt-14-task3`, based on 00ebf83 (Task 1 on feat/pm-integrations). No push.

## Result

- Full run (remote Docker, node:26): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 208 files passed (1 skipped), 3826 tests passed (1 skipped). After a final import-format edit, `pnpm vitest run lib/services app/actions` re-run: 63 files, 1516 tests passed.
- New tests failed first (`archiveTask is not a function`, module `duplicate-service` missing), then passed: `lib/services/task-archive.test.ts` (8), `lib/services/mark-duplicate.test.ts` (15).
- `task-scope.test.ts` is unchanged and passes.
- No schema change, no migration.

## Exports

`lib/services/task-service.ts` (new section `// ─── Archive ───`, at the end of the file)
```ts
export function archiveTask(actor: Actor, taskId: string): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
export function unarchiveTask(actor: Actor, taskId: string): Promise<{ ok: true; changed: boolean } | TaskServiceError>;
export const NO_LIST_ERROR = "This task is not in a list, so it has no statuses.";   // was private; now exported for duplicate-service
```

`lib/services/duplicate-service.ts` (new; PF-18: not in task-link-service, so no import cycle)
```ts
export const CANCELLED_STATUS_MISSING_ERROR = "This list has no Cancelled status. Give a closed status the role cancelled first.";
export function markDuplicate(actor: Actor, input: { taskId: string; duplicateOfTaskId: string; comment?: unknown /* Tiptap doc */ }):
  Promise<{ ok: true; changed: boolean; linked: boolean; status: { id: string; name: string; type: string }; commentId: string | null } | TaskServiceError>;
```
It imports `linkTasks` (task-link-service), `setTaskStatus` + `NO_LIST_ERROR` (task-service), `createComment` (comment-service), `statusIdByRole` (status-landing). `task-link-service.ts` is not edited, so Task 8 can still append to it.

`app/actions/task.ts`: `archiveTask` / `unarchiveTask` keep their signatures and the `{ ok: true } | { error }` result; they call the services through `webActor(session)`. Import hunks: `archiveTask as archiveTaskCore` and `unarchiveTask as unarchiveTaskCore` added to the existing task-service import. No other import changed (everything else is still used by other actions).

## Behavior

Archive (Ruling 3)
- Read-only actor, then `resolveTaskContext(taskId, actor)` ("Task not found" for missing or trashed), then `actorRequireEditAccess`.
- The update adds `.returning({ id })` and a guard: archive `is_archived = false`, unarchive `is_archived = true`, plus `notDeleted()`. Archive still clears the four pin fields.
- `task_archived` / `task_unarchived` are logged through `withActorSource(actor, {})` only when a row changed. For web the meta stays `{}`, as before. The refresh uses `taskRevalidatePaths(ctx)` with `{ taskId }`, again only when changed.
- Web effect: a double click no longer writes two activity rows (the deliberate fix in Ruling 3). The undo toast code is untouched; the wrapper still returns `{ ok: true }` on a repeat.

`markDuplicate` (Ruling 2, PF-18, PF-37)
- Order: read-only, `resolveTaskContext`, Edit, `NO_LIST_ERROR` for a listless task, `statusIdByRole(db, listId, "cancelled")` (null returns `CANCELLED_STATUS_MISSING_ERROR`, nothing written), `linkTasks(duplicate_of)` (every 0.12.0 error passes through; its per-task advisory lock and rules are untouched), `setTaskStatus(..., { sameListOnly: true })`, optional `createComment`, then one `marked_duplicate` row `{ duplicateOfTaskId, target_title, target_number }` through `withActorSource`.
- `changed = link.changed || status.changed`. The comment and the activity row happen only when `changed`, so a repeat posts nothing and logs nothing.
- Extra: one final `refreshWorkspace` (list path, `{ taskId }`) after the activity row, because the link and status refreshes fire before that row exists. Only when changed.
- The target's title and `seqNumber` come from one select on `task` with `notDeleted()`. If the row were gone, the log omits both fields.
- PF-37 notes, also in the code comment:
  - (a) Default four-status lists have no `cancelled` role, so the tool answers `CANCELLED_STATUS_MISSING_ERROR` until an admin adds one. Task 9's tool description failure note and Task 13's user guide must say so. The error text is the brief's exact string.
  - (b) The comment is best effort: if `createComment` fails after the status moved, the call still returns ok with `commentId: null`, and a retry changes nothing, so it never posts the comment.
  - (c) A move to a CLOSED status still sends `task_completed` ("X completed ...") to watchers for a cancelled duplicate. Accepted, not changed.
- If the status step errors after the link was written, the error is returned and the link stays. A retry finishes the call.

## Tests

- `task-archive.test.ts`: Edit needed, pin fields cleared, rendered where clause (`id`, `deleted_at is null`, `is_archived = $2` with false / true), repeat changes nothing, agent write logs `{ source, agentId }`, read-only refused, trashed task, refresh paths (list, and listless project + workspace) with taskId only when changed, unarchive mirror.
- `mark-duplicate.test.ts`: no cancelled status refuses before any write, call order (lookup, link, status, comment, log), repeat, half-done retry, link error passthrough (`DUPLICATE_CHAIN_ERROR`, `DUPLICATE_ALREADY_ERROR`), status error after link, one log row with meta, agent id in the log, no comment when none given, best-effort comment failure, listless task, read-only, missing task, Edit needed.
- The mark-duplicate test mocks `linkTasks`, `setTaskStatus`, `createComment` and `statusIdByRole` at the module boundary. The 0.12.0 link rules stay covered by `task-link-service.test.ts`.

## Concerns

- Biome: the new files show `useImportType` (inline `type` imports, the repo's style, same as `task-link-service.ts`) and `useImportsFirst` in the two tests (imports after `vi.mock`, same as `task-service-write.test.ts`). No diagnostics fall in my hunks of `task-service.ts` or `app/actions/task.ts`.
- `lib/services/task-service.ts` end of file and `app/actions/task.ts` import block are hot files (PF-41). My hunks are the Archive section at the end of `task-service.ts` and two import lines, so expect a trivial conflict if another task also appends at the end.
- `.claude/memory/reference-project-map.md` does not exist in this worktree (Read failed: "File does not exist"), so I did not read it.

## Worth remembering (project map lines for the lead)

- `lib/services/duplicate-service.ts`: `markDuplicate` composes `linkTasks` (task-link-service), `setTaskStatus` (task-service) and `createComment`; it lives in its own file so those three services do not import each other in a cycle.
- `lib/services/task-service.ts` `archiveTask` / `unarchiveTask`: shared by the web actions and MCP; log and refresh only when a row changed.

## Fix round 1

1. `markDuplicate` idempotency. After the link step, it reads the task's current status (`ctx.statusId`, one select on `list_status`). When that status has the role `cancelled`, it does not call `setTaskStatus`: the result carries the current status with `changed: false`. A repeat then moves nothing, posts no comment and writes no second `marked_duplicate` row, even when the task sits in a second cancelled-role status that `statusIdByRole` does not return. A new link on a task already cancelled still counts as a change (`linked: true`, comment posted, one log row) with no move. A task with no `statusId` skips the select and moves as before. New tests (two cancelled-role statuses, task in the second): a repeat changes nothing; a new link changes without a move. Both failed first.
2. `mark-duplicate.test.ts` now imports `NO_LIST_ERROR` from `task-service` instead of repeating the literal. The `task-service` mock keeps the real module (`importOriginal`) and replaces only `setTaskStatus`, so the test also mocks notifications, storage, workspace limits and space recipients, as `task-archive.test.ts` does.
3. Note for Task 9: `commentId: null` with a comment given means the comment was not posted (it failed, or the call changed nothing). The tool's result text should tell the agent to post it with `add_comment`.

Verification: `pnpm typecheck` clean; `pnpm vitest run lib/services app/actions` 63 files, 1518 tests passed (1 skipped).
