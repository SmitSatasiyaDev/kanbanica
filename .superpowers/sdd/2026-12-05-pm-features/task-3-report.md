# Task 3 report: Task model in services (type, external ref, subtask status, landing, done role, moves, restore, CSV)

Branch `wt-pm-task3`, from `feat/pm-card-model` (Task 1 at 2092b75).

Status: DONE_WITH_CONCERNS (concerns at the end; none block Tasks 4 to 6).

## What was implemented

- `TaskContext.externalRef` comes from the existing `resolveTaskContext` select (no new select).
- `lib/services/task-service.ts`
  - New exports: `findTaskIdByRef`, `findRefClash`, `isExternalRefConflict`. `CreateResult` is now `{ taskId; created } | { error; code? }`.
  - `createTask` / `createSubtask`: `type` and `externalRef` validation for every actor before any write; a repeated ref returns the existing task with `created: false` and writes nothing (no activity, no notification, no self-assignment, no capacity use). A second lookup runs inside the transaction, right after `requireTaskCapacity`, and throws a module-private `RefShortCircuit` that rolls the reservation back. A unique violation on `task_list_external_ref_unique` (found by walking `.cause`) re-looks the ref up. `defaultStatusId` is gone: both use `landingStatusId(db, listId)`.
  - `createSubtask` gains `statusId` (a status of the parent's own list, else `"Status not found"`; a listless parent has none), `type` (epic refused), `externalRef` and `tagIds` (workspace tags only, inserted in the same transaction).
  - `updateTask`: the existing select also reads `type`, `externalRef`, `parentTaskId`, `listId`. Changed type logs `type_changed`; a changed ref checks for a clash (`EXTERNAL_REF_TAKEN_ERROR`), is written, then logs `external_ref_changed`; both through `withActorSource`. A unique violation on the update reads as the same error.
  - `completeTask` uses `doneStatusId`. `queryTaskSearch` matches the ref (`ILIKE`) and returns `type`, `externalRef`. `listMyTasks` returns `type`. `getTaskCard` returns `type`, `externalRef`, `archived`. `listTaskStatuses` returns `role`.
- `lib/services/agent-assignment-service.ts` (F4): `listAgentTasks` selects and returns `type`. The 0.11.0 self-assignment stays inside the create transaction after the task insert; the sentinel comes before it.
- `app/actions/task.ts`
  - `createTask` / `updateTask` / `createSubtask` data types gain `type` and `externalRef`. `createSubtask` takes an optional fifth argument `{ statusId, type, externalRef, tagIds }`, passed on field by field. Web `createTask` / `createSubtask` return `{ taskId; created }`.
  - `moveTask`: both fallbacks use `landingStatusId`; when `ctx.externalRef` is set, one extra select (after every existing select, before the update) refuses a target list that holds the ref; the update maps a unique violation to the same error.
  - `bulkMoveTasks`: reads every task first (its existing select, now with `externalRef`), refuses the whole batch when two moved tasks share a ref or when a task that stays in the target list holds one (one `findRefClash` select for the set), picks the fallback status with `pickLandingStatus` on the rows it already fetched (F15, no new select), and runs all the updates and sprint clears in one transaction (unique violation maps to the same error). Logs and notifications run after the commit.
  - `bulkUpdateStatus` (F5a): `affected` also reads `listId` and `externalRef`; for tasks whose list changes, duplicate refs or a clash in the status's list refuse the call; the update maps a unique violation.
  - `duplicateTask` copies `type` and sets `externalRef: null` on the copy and its subtasks.
- `lib/trash.ts` `restoreTasks(tx, ids)` returns `{ restored, clearedRefs }`. The first statement is the ref-clearing CTE (ids bound with `sql.join`, not `ANY`, per F14). `app/actions/trash.ts` reads `.restored` and writes one `external_ref_cleared_on_restore { ref }` per cleared row through `writeActivityLogBulk` after the transaction.
- CSV: `EXPORT_BASE_COLUMNS` has `Type` after `Priority` and `External Ref` after `Parent Task`. Import key `type` (after `priority`; aliases `type`, `task type`, `issue type`, `card type`). `validateImportRow`: blank is `task`, a case-insensitive match, else ``Type "<raw>" is invalid. Valid values: task, feature, bug, chore, spike, epic``; `epic` with a parent is `EPIC_SUBTASK_ERROR`. `resolveDefaultStatus` uses `pickLandingStatus` (F2); `buildValidationContext` selects `role` and `orderIndex`. `bulkImportTasks` writes `type`. The CSV template has a Type column (example `task`).

## TDD evidence

RED, before any production code (`pnpm vitest run` on the touched files):
- Services group (`lib/services/task-service-write.test.ts`, `task-service.test.ts`, `task-context.test.ts`, `agent-assignment-service.test.ts`): `Test Files 4 failed`, `Tests 51 failed | 212 passed (263)`. Failures were the new behavior missing (no `externalRef` on the context, no `created`, no `type` / `role` in the selects, no ref lookups, no type validation).
- Remaining group (`app/actions/task-move-ref.test.ts`, `lib/trash.test.ts`, `app/actions/trash.test.ts`, `lib/import-export`): `Test Files 9 failed | 4 passed`, `Tests 46 failed | 129 passed (175)`.

GREEN, same files after implementation: `Test Files 17 passed (17)`, `Tests 400 passed (400)`; `app/actions/task-scope.test.ts` and `task-bulk-scope.test.ts` were not edited and pass.

One failure I had not predicted: `an agent's events carry its id` (my own test) needed the real permission ladder for an agent actor, as the existing agent describes set up. Fixed in the test.

## Verification (fresh output, final state)

Run in Docker (`node:26-bookworm-slim`, worktree mounted, one long-lived container `kanbanica-test-agent-acd90fe1405cae4c6` removed at the end):
- `pnpm typecheck`: exit 0.
- `pnpm lint:tokens`: `lint:tokens: clean`.
- `pnpm test`: `Test Files 185 passed (185)`, `Tests 3028 passed (3028)`.
- `pnpm db:generate`: `No schema changes, nothing to migrate`. No schema change in this task.
- Restore SQL against real Postgres 16 (throwaway container, `db/migrations/*.sql` applied, rows seeded with literal ids, container and temp file removed afterwards). Eleven rows, eight ids restored together: the task holding a ref that a live task also holds was cleared; of two trashed tasks with one ref, the larger id was cleared and the smaller kept; a trashed task with no rival, a rival that stays in the Trash, and a task in another list all kept their refs; a subtask trashed with its parent (`deleted_with_parent_id`) was cleared when a live task held its ref. The clear step returned exactly `b1`, `c2`, `f-sub`, and restoring all eight rows afterwards raised no unique violation.
- `biome check` on the touched files: no new finding classes. Left as is: `noAwaitInLoops` in the new `bulkMoveTasks` loops (the old loop had them too; the order is sequential on purpose), `useImportType` on the inline `type` imports (the repo's style), `useImportsFirst` in tests that import after `vi.mock` (the repo's style), and the pre-existing format and import-order findings in files I only touched. The files I created or rewrote hunks in follow `biome format`.

## Exact interfaces for later tasks

```ts
// lib/services/task-service.ts
export type CreateTaskInput = { /* existing */ type?: TaskType; externalRef?: string | null };
export type CreateSubtaskInput = { /* existing */ statusId?: string; type?: TaskType; externalRef?: string | null; tagIds?: string[] };
export type CreateResult = { taskId: string; created: boolean } | { error: string; code?: string };
export type UpdateTaskPatch = { /* existing */ type?: TaskType; externalRef?: string | null };
export function findTaskIdByRef(database: Pick<typeof db, "select">, listId: string, ref: string):
  Promise<{ id: string; isArchived: boolean; parentTaskId: string | null } | null>;   // parentTaskId added for F5(d)
export function findRefClash(database: Pick<typeof db, "select">, listId: string, refs: string[], excludeIds?: string[]):
  Promise<{ id: string } | null>;
export function isExternalRefConflict(error: unknown): boolean;
// TaskCard gains: type: TaskType; externalRef: string | null; archived: boolean
// MyTask gains: type: TaskType            (so list_agent_tasks items carry it too)
// SearchTaskResult gains: type: TaskType; externalRef: string | null
// listTaskStatuses rows gain: role: StatusRole | null
```
- `TaskContext.externalRef: string | null` (`lib/services/task-context.ts`).
- `restoreTasks(tx, ids): Promise<{ restored: string[]; clearedRefs: { id: string; ref: string }[] }>` (`lib/trash.ts`; type `ClearedRef` exported).
- Web actions (`app/actions/task.ts`): `createTask(...)` and `createSubtask(...)` return `{ taskId; created } | { error }`; `createSubtask(workspaceId, spaceId, parentTaskId, title, extra?)`.
- CSV: `IMPORT_FIELD_KEYS` / `FIXED_MAPPABLE_FIELDS` / `CSV_TEMPLATE_HEADERS` gain `type`; `MappedTaskData.type: TaskType`; `ListStatusOption` gains optional `role` and `orderIndex`.

## Deviations and decisions

1. **`findTaskIdByRef` returns `parentTaskId` too.** F5(d) needs it for `createSubtask`; the brief's `{ id, isArchived }` is a subset, so callers written to the brief still work.
2. **`findRefClash` is an addition** (one shared lookup for `updateTask`, `moveTask`, `bulkMoveTasks`, `bulkUpdateStatus`). It uses `inArray` / `notInArray`, so each moved or edited task's own row is left out.
3. **`updateTask` ref lookup runs right after the existing-row select**, before the description snapshot and storage cleanup, not after every select. A refusal must leave the task untouched; the lookup only runs when a changed ref is present, so web select order for existing inputs is unchanged.
4. **`bulkMoveTasks` select order changes for multi-task calls.** It now reads all tasks first, then the status names, then moves. A single task makes the same eight selects in the same order as before (tested), which is all the existing scope tests use. The moves and sprint clears are one transaction (F5b); activity logs and notifications follow it.
5. **`bulkMoveTasks` dedupes `taskIds`** (a repeated id used to be skipped the second time because the first move changed the list; reading first would otherwise move it twice).
6. **The web `createSubtask` passes only the four named extras**, not a spread, so a client cannot override `parentTaskId` or `workspaceId`.
7. **An empty-string `externalRef` is invalid on create and update**; clear a ref with `null`.
8. **`createTask` with a ref held by a subtask** returns that subtask (`created: false`). F5(d) only asks for the parent check on `createSubtask`, so I did not add one to `createTask`.

## Self-review

- Every item in the brief and in F2, F4, F5 (a to d), F14, F15, F26 has a test (listed in the commit) or a recorded real-Postgres check above.
- The F26 landing and done order are asserted by rendering the `ORDER BY` from the write path; the pure pickers are covered by Task 1's tests and by `bulkMoveTasks` / `validateImportRow` fixtures here.
- No new select in any web path without its new input (a ref, a type, a template), except `landingStatusId` / `doneStatusId` replacing the old two-step lookups.
- I wrote my first edit of the write-test harness through a script before noticing the rule against it; the result is identical to an `Edit` and everything after used `Edit` / `Write`.

## Concerns for the lead

- Deviation 4: the select order of `bulkMoveTasks` for several tasks. If a later task adds a queue-fed test for it, feed it in the new order (all task rows, the clash select if any ref, status names, then the move, sprints, recipients).
- `createTask` with a ref held by a subtask returns the subtask as the "existing task" (Deviation 8). Task 6 may want `create_task` to refuse a holder with a `parentTaskId`; say so if you want that in the service instead.
- Biome `noAwaitInLoops` on the new `bulkMoveTasks` loops (advisory).

## Worth remembering (project map)

No project map file exists in the worktree (`.claude/memory/reference-project-map.md`: the folder `.claude/memory` is missing), so there is no line to edit. Suggested map line: "External ref rules live in `lib/services/task-service.ts` (`findTaskIdByRef`, `findRefClash`, `isExternalRefConflict`); every path that changes `task.list_id` (`moveTask`, `bulkMoveTasks`, `bulkUpdateStatus` in `app/actions/task.ts`) and `restoreTasks` in `lib/trash.ts` must keep a ref unique per list."

## Fix round 1

`feat/pm-card-model` (e4955e0) was merged into `wt-pm-task3` first (fast-forward).

1. **A ref held by a subtask is refused on `create_task`** (lead ruling; replaces Deviation 8). `heldRefResult(held, expectedParentId: string | null)` and `refRaceResult(listId, ref, expectedParentId)` now take a required, nullable parent. `createTask` passes `null` at all three sites (pre-check, in-transaction sentinel, 23505 race), so any holder with a parent returns `EXTERNAL_REF_TAKEN_ERROR` and nothing is created or self-assigned. `createSubtask` passes `parentTaskId` as before. Tests (`lib/services/task-service-write.test.ts`, "a ref held by a subtask is a clash, not a repeat"): found before the transaction, found inside the transaction (rolls back the reserved task number), found after a unique violation. Turning the parent check off makes these three fail (and the createSubtask ones for another parent's subtask or a top-level holder).
2. **`updateTask` deletes unreferenced inline description files after the update succeeds.** The description block only collects them (`unreferencedInline`); the storage delete and the attachment rows delete run after the `db.update` try/catch. A refused update (23505 race) deletes nothing. Test: "no file is deleted when the update is refused...".
3. **`restoreTasks` never fails on a ref.** I picked savepoint plus one retry (simpler than a CASE / NOT EXISTS in the UPDATE, which would also need the smaller-id rule between tasks restored together, the subtasks, and returning the cleared refs). `restoreTasks` runs the clearing CTE and the restore in a savepoint (`tx.transaction`); on a unique violation on `task_list_external_ref_unique` (`isExternalRefConflict`) the savepoint is undone and it runs once more, so the clearing step sees the task that took the ref. A second conflict, or any other error, is thrown. `isExternalRefConflict` moved to the pure `lib/external-ref.ts` (re-exported from `task-service.ts`) so `lib/trash.ts` does not import the task service. Tests (`lib/trash.test.ts`): retry clears the new holder's ref and returns it; a drizzle-wrapped (`cause`) error is recognized; only one retry; other errors and other unique constraints are not retried.

Deviation 8 and the matching concern are closed by item 1.

Checks (Docker, `kanbanica-test-agent-acd90fe1405cae4c6`): `pnpm exec tsc --noEmit` clean; `pnpm lint:tokens` clean; `pnpm test`: 187 files, 3127 tests passed. Biome format clean on `lib/trash.ts`, `lib/trash.test.ts`, `lib/external-ref.ts`; other Biome findings on `task-service.ts` and its test are the pre-existing, advisory ones.
