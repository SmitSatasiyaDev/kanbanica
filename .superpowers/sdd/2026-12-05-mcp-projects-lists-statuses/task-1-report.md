# Task 1 report (relayed by lead from implementer hand-back; worktree agent could not write here)
Commit 3a7256c feat(services): shared status service for web and MCP
## Built
- lib/services/workspace-gate.ts: actorCanUseWorkspace moved unchanged out of task-service.ts (which imports it).
- lib/services/status-service.ts: DEFAULT_STATUSES, statusRowsFor, error constants, listStatuses, createStatus, updateStatus, deleteStatus.
  - updateStatus refuses type change of the last CLOSED status.
  - deleteStatus: one db.transaction returning outcome. Order: active count -> STATUS_IN_USE+taskCount; archived/trashed count -> STATUS_USED_BY_HIDDEN_TASKS_ERROR; last CLOSED -> LAST_CLOSED_STATUS_ERROR; delete.
  - update/delete bound by id AND list_id.
- app/actions/list.ts: createListStatus/updateListStatus/deleteListStatus/getListStatuses are wrappers; local DEFAULT_STATUSES, statusNameTaken, duplicateStatusError, getNextStatusOrderIndex removed; createList uses statusRowsFor(listId, DEFAULT_STATUSES).
- docs/bugs: 2 bug/solution pairs dated 2026-12-05.
## TDD
- RED: vitest status-service.test.ts -> "Cannot find package '@/lib/services/status-service'".
- GREEN: 23 tests pass (statusRowsFor 1, listStatuses 4, createStatus 6, updateStatus 5, deleteStatus 7).
- Mutation check: dropping eq(listId) from update made "binds the update to the authorized list" fail; reverted.
## Verification (Docker)
- status-service, list-scope, task-service, task-service-write: 127 passed, no existing test edited.
- pnpm typecheck exit 0; biome on status-service.ts, workspace-gate.ts exit 0.
- Full pnpm test: 147 files, 2010 tests passed.
- Biome: status-service.test.ts 7 useImportsFirst (vi.mock layout, same as list-scope.test.ts); list.ts/task-service.ts findings only on untouched lines.
## Deviation / concerns
1. Brief said authorizeList/authorizeStatus then actorCanUseWorkspace(ctx.workspaceId); a Denied has no ctx so the gate cannot run on forbidden. Added local authorizeWithGate in status-service.ts: resolveListContext/resolveStatusContext -> actorCanUseWorkspace -> checkSpaceAccess. Same selects, gate first.
2. No enum validation of type/dashboardCategory in service; left to MCP zod schema.
