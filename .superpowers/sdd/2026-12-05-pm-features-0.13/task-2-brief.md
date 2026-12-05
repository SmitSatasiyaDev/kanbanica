### Task 2: Task service writes (waiting trigger, `notify`, `statusRoles`)

**Files:**
- Modify: `lib/services/task-service.ts` (`setTaskStatus`, `createTask`, `createSubtask`, `listMyTasks`, `MyTask`)
- Modify: `app/actions/task.ts` (`bulkUpdateStatus` only)
- Tests: `lib/services/task-service-write.test.ts`, `lib/services/task-service.test.ts`, create `app/actions/task-bulk-waiting.test.ts`. `task-bulk-scope.test.ts`, `task-scope.test.ts` and `sprint-scope.test.ts` must pass unchanged.

**Interfaces:**
- Consumes: Task 1 (`waiting_on_you`, `includeActorUser`); 0.12.0 `StatusRole`, `list_status.role`.
- Produces:
  - `CreateTaskInput.notify?: boolean` and `CreateSubtaskInput.notify?: boolean` (default true; Ruling 11).
  - `listMyTasks(actor, opts & { statusRoles?: StatusRole[] })`.
  - `MyTask.status.role: StatusRole | null`.
  - `export function waitingActorName(actor: Actor): string` (Ruling 6 name rule).
- `setTaskStatus` changes:
  - The existing `newStatus` select also reads `role`.
  - When `statusChanged && newStatus.role === "waiting_on_owner"`, after the existing watchers select:
    1. One select `taskAssignee.userId where taskId`.
    2. `waitingIds` = assignees ∪ (`actor.source !== "web"` ? [`actor.userId`] : []).
    3. `createNotifications({ triggerType: "waiting_on_you", recipientIds: waitingIds, includeActorUser: actor.source !== "web", actorAgentId: actorAgentId(actor), entityType: "TASK", entityId: taskId, title, muteCheckEntityIds: [taskId] })`.
    4. The watcher fan-out drops `waitingIds`.
- `bulkUpdateStatus` changes:
  - `statusRow` select adds `role`.
  - When the role is `waiting_on_owner` and `changed.length > 0`: one select of `(taskId, userId)` from `taskAssignee` for the changed ids, after the watcher select.
  - `createBulkNotifications` with `waiting_on_you` and the Ruling 6 bulk titles.
  - Each task's status-changed recipients drop that task's assignees.

- [ ] **Step 1: Write the failing tests.**
  - `task-service-write.test.ts`:
    - `"moving into a waiting_on_owner status notifies human assignees with waiting_on_you"`
    - `"an agent's move also notifies its owner with includeActorUser"`: the title equals `` `Bot (agent) is waiting on you: "Fix login"` ``.
    - `"an MCP move without a session names the person as an agent"`: `` `Rohit (agent) is waiting on you: "Fix login"` ``.
    - `"a web person's move passes includeActorUser false"`
    - `"waiting recipients don't also get task_status_changed"`
    - `"a status without the role makes no assignee select"`
    - `"re-setting the same waiting status sends nothing"`
    - `"createTask with notify false sends no notification and skips the project member lookup"`
    - `"createTask with notify false still logs task_created and refreshes"`
    - `"createSubtask with notify false sends nothing"`
  - `task-service.test.ts`:
    - `"listMyTasks returns status.role"`
    - `"statusRoles filters by role and drops the not-CLOSED default"`
  - `task-bulk-waiting.test.ts`:
    - `"bulkUpdateStatus into a waiting status sends waiting_on_you to assignees, grouped"`
    - `"leaves them out of the status-changed notification"`
    - `"a status without the role makes no extra select"`
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/services/task-service-write.test.ts lib/services/task-service.test.ts app/actions/task-bulk-waiting.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above.
- [ ] **Step 4: Run.** Run in Docker: `pnpm vitest run lib app/actions && pnpm typecheck && pnpm test`. Expected: PASS, with the scope tests unchanged.
- [ ] **Step 5: Commit** `feat(tasks): waiting on you notification, quiet create and status-role filter`.

**Acceptance:** a move into a waiting status tells the right people once; `notify: false` creates silently.

---

