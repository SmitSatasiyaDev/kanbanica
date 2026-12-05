### Task 3: Task model in services (type, ref, subtask status, landing, done role, moves, restore, CSV)

**Files:**
- Modify: `lib/services/task-service.ts`, `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`
- Modify: `lib/services/task-context.ts` (`TaskContext.externalRef`, same select), `lib/services/task-context.test.ts`
- Modify: `app/actions/task.ts` (`createTask` / `updateTask` data types, `createSubtask` passthrough, `moveTask`, `bulkMoveTasks`, `duplicateTask`), `app/actions/task-scope.test.ts` and `app/actions/task-bulk-scope.test.ts` (must pass unchanged), `app/actions/task-move-ref.test.ts` (create)
- Modify: `lib/trash.ts`, `lib/trash.test.ts`
- Modify: `lib/import-export/export-tasks.ts`, `column-mapping.ts`, `validate-row.ts`, `bulk-import-tasks.ts`, `csv-template.ts` and their tests

**Interfaces:**
- Consumes: Task 1 (`TaskType`, `isTaskType`, `EPIC_SUBTASK_ERROR`, `INVALID_TYPE_ERROR`, `normalizeExternalRef`, the ref errors, `landingStatusId`, `doneStatusId`, the new events).
- Produces (`task-service.ts`):
  ```ts
  export type CreateTaskInput = { /* existing */ type?: TaskType; externalRef?: string | null };
  export type CreateSubtaskInput = { /* existing */ statusId?: string; type?: TaskType; externalRef?: string | null; tagIds?: string[] };
  export type CreateResult = { taskId: string; created: boolean } | { error: string; code?: string };
  export type UpdateTaskPatch = { /* existing */ type?: TaskType; externalRef?: string | null };
  export function findTaskIdByRef(database: Pick<typeof db, "select">, listId: string, ref: string): Promise<{ id: string; isArchived: boolean } | null>;
  export function isExternalRefConflict(error: unknown): boolean; // Postgres 23505 on constraint task_list_external_ref_unique
  // TaskCard gains: type: TaskType; externalRef: string | null; archived: boolean
  // MyTask gains: type: TaskType
  // SearchTaskResult gains: type: TaskType; externalRef: string | null
  // listTaskStatuses rows gain: role: StatusRole | null
  ```
  - Validation, before any write, for every actor:
    - `type` must satisfy `isTaskType`, else `INVALID_TYPE_ERROR`.
    - A subtask (`createSubtask`, or `updateTask` on a task with `parentTaskId`) with `type: "epic"` → `EPIC_SUBTASK_ERROR`.
    - `externalRef` → `normalizeExternalRef`, null → `EXTERNAL_REF_INVALID_ERROR`.
    - No list → `EXTERNAL_REF_NEEDS_LIST_ERROR`.
  - `createTask` / `createSubtask` with a ref, after the access, list and status checks:
    - `findTaskIdByRef` outside the transaction. Found → `{ taskId, created: false }`.
    - Inside the transaction, right after `requireTaskCapacity`, the same lookup on `tx`. Found → throw an `ExistingRefFound` sentinel (module-private class carrying the id), caught outside the transaction → `{ taskId, created: false }`. The rollback undoes the task-number reservation.
    - On `isExternalRefConflict(error)` from the insert: re-run `findTaskIdByRef` → `{ taskId, created: false }`.
    - Every new task returns `created: true`.
    - A `created: false` result writes no activity row, sends no notification and adds no 0.11.0 self-assignment.
  - `createSubtask` with `statusId`:
    - Must be a status of the subtask's list (the parent's `listId`), else `"Status not found"`.
    - A listless parent with a `statusId` → `"Status not found"`.
    - Without `statusId` → `landingStatusId`.
    - `tagIds` validated like `createTask` (workspace tags only) and inserted in the same transaction.
  - `createTask` / `createSubtask` without `statusId` use `landingStatusId(db, listId)`. Null → `"List has no statuses"`. The old `defaultStatusId` is removed. Fixtures that queued its two-step fallback get one row.
  - `updateTask`:
    - The existing `existing` select also reads `type`, `externalRef`, `parentTaskId` and `listId` (same query).
    - A changed `type` → `type_changed` `{ from, to }`.
    - A changed `externalRef`: when non-null, a conflict lookup (after the existing selects) excluding this task → `EXTERNAL_REF_TAKEN_ERROR`. Write it, then log `external_ref_changed` `{ from, to }`.
    - `isExternalRefConflict` on the update → `EXTERNAL_REF_TAKEN_ERROR`.
    - Non-web actors wrap meta in `withActorSource`.
  - `completeTask` uses `doneStatusId(db, ctx.listId)`.
  - `queryTaskSearch`'s text match adds `OR ${task.externalRef} ILIKE ${q}` and selects `type`, `externalRef`. `listMyTasks` selects `type`. `getTaskCard` selects `type`, `externalRef`, `isArchived`.
- `TaskContext` gains `externalRef: string | null` from the existing `resolveTaskContext` select.
- `app/actions/task.ts`:
  - `createTask` data gains `type?: TaskType`, `externalRef?: string | null`. `updateTask` data gains `type?: TaskType`, `externalRef?: string | null`. The return types stay compatible (`{ taskId }` gains `created`).
  - `moveTask`: when `ctx.externalRef` is set, select a live task with that ref in `targetListId` (after every existing select). Found → `{ error: EXTERNAL_REF_TAKEN_ERROR }`. Both `firstOpen` fallbacks become `landingStatusId(db, targetListId)` (null → the existing "Target list has no statuses").
  - `bulkMoveTasks`: read `externalRef` in its existing task select. If any moved task has a ref, one select for live tasks in the target list whose ref is in that set (excluding the moved tasks). Any hit refuses the whole batch with `EXTERNAL_REF_TAKEN_ERROR`. Replace the "first OPEN" fallback with `landingStatusId`.
  - `duplicateTask`: copy `type` on the task and its subtasks; `externalRef: null`.
- `lib/trash.ts` `restoreTasks(tx, taskIds)`:
  - First statement: clear clashing refs and return what was cleared, as `{ id, ref }[]`.
    ```sql
    WITH clash AS (SELECT t.id, t.external_ref AS ref FROM task t
      WHERE (t.id = ANY($ids) OR t.deleted_with_parent_id = ANY($ids))
      AND t.deleted_at IS NOT NULL AND t.external_ref IS NOT NULL
      AND EXISTS (SELECT 1 FROM task o WHERE o.list_id = t.list_id AND o.external_ref = t.external_ref AND o.id <> t.id
                  AND (o.deleted_at IS NULL OR ((o.id = ANY($ids) OR o.deleted_with_parent_id = ANY($ids)) AND o.id < t.id)))
        FOR UPDATE) UPDATE task SET external_ref = NULL, updated_at = now() FROM clash WHERE task.id = clash.id RETURNING clash.id, clash.ref
    ```
  - For each cleared row, write `external_ref_cleared_on_restore` `{ ref }` with the restoring user (`writeActivityLogBulk` after the transaction, from the returned list). `restoreTasks` returns `{ restored: string[]; clearedRefs: { id: string; ref: string }[] }`. Update its one caller (`app/actions/trash.ts`) to read `.restored`.
- CSV:
  - `EXPORT_BASE_COLUMNS` inserts `"Type"` after `"Priority"` and `"External Ref"` after `"Parent Task"`.
  - Import mapping key `type` (aliases `type`, `task type`, `issue type`, `card type`).
  - `validateImportRow`: blank → `task`. A case-insensitive match of `TASK_TYPES` → that value. Otherwise ``Type "<raw>" is invalid. Valid values: task, feature, bug, chore, spike, epic``. `epic` on a row with a parent → `EPIC_SUBTASK_ERROR`.
  - `bulkImportTasks` writes `type`. The CSV template gains a Type column.

- [ ] **Step 1: Write the failing tests.**
  - `task-service-write.test.ts`:
    - `"createTask stores type and externalRef"`.
    - `"a repeated ref returns the existing task with created false and writes nothing"`: no insert, no activity, no notification call.
    - `"a ref found inside the transaction rolls back and returns the existing task"`: the sentinel path; the `requireTaskCapacity` mock sees the rollback.
    - `"a unique violation on the ref index returns the existing task"`.
    - `"an invalid ref is refused before any write"`: newline; 201 characters.
    - `"a ref without a list is refused"`.
    - `"a session's repeated create does not self-assign"`.
    - `"createSubtask uses the given status of the parent's list"`.
    - `"createSubtask refuses a status of another list"`.
    - `"createSubtask with an epic type is refused"`.
    - `"without statusId a new task lands on the todo role, not Plans"`: the landing select is ordered by role first.
    - `"updateTask logs type_changed and external_ref_changed"`.
    - `"updateTask refuses a ref another task in the list holds"`.
    - `"updateTask makes no ref lookup when externalRef is absent"`: web select count unchanged.
    - `"completeTask prefers the done role over an earlier CLOSED status"`.
  - `task-service.test.ts`:
    - `"search matches the external ref and returns type"`.
    - `"listMyTasks returns type"`.
    - `"getTaskCard returns type, externalRef and archived"`.
    - `"listTaskStatuses returns role"`.
  - `task-move-ref.test.ts`:
    - `"moveTask refuses a target list where the ref is taken"`.
    - `"moveTask without a ref makes no extra select"`.
    - `"bulkMoveTasks refuses the whole batch on one clash"`.
    - `"the fallback status uses landingStatusId"`.
  - `lib/trash.test.ts`:
    - `"restore clears a ref that a live task holds"`.
    - `"two restored tasks with one ref keep it on the smaller id"`.
    - `"restore without clashes clears nothing"`.
  - Import/export tests:
    - `"export has Type after Priority and External Ref after Parent Task"`.
    - `"import maps a Type column case-insensitively"`.
    - `"an unknown type is a row error with the valid list"`.
    - `"epic on a subtask row is a row error"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/task-service-write.test.ts lib/services/task-service.test.ts app/actions/task-move-ref.test.ts lib/trash.test.ts lib/import-export`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app && pnpm typecheck && pnpm test`. Expected: PASS, with `task-scope.test.ts`, `task-bulk-scope.test.ts` and `sprint-scope.test.ts` unchanged.
- [ ] **Step 5: Commit** `feat(tasks): card type, external refs and subtask status`.

**Acceptance:** a retried create with the same ref never makes a second card. New tasks land on Todo in a full-workflow list. Refs stay unique through moves, restores and copies.

---

