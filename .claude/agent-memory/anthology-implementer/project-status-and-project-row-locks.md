---
name: 'Status and project writes lock a parent row'
description: 'Status writes lock the list row FOR NO KEY UPDATE, createProject locks the workspace row FOR UPDATE; status board order rules; how tests assert it'
metadata:
  type: project
  modified: 2026-12-05
---

lib/services/status-service.ts runs create, update, delete and reorder of statuses in one transaction that first locks the list row with FOR NO KEY UPDATE (not FOR UPDATE, so the key-share lock of task and status inserts is not blocked). createProject (lib/services/project-create-service.ts) locks the workspace row FOR UPDATE, the same row the task and member limit gates lock. Tests assert the lock through dbState.selectLog in test/authz-mock.ts (table, lock mode, inTx per select). Why: the rules (unique name, next orderIndex, last CLOSED status, no tasks on the status, exact id set on reorder) are checks against sibling rows, so parallel calls need to take turns. How to apply: a new status or project write path must take the same lock first; mocked-select queues need one extra entry for the lock select, and createStatus / a type change in updateStatus / updateStatus with position also read the board (statusColumns, board order) before writing. Board order is OPEN, ACTIVE, CLOSED indexed 1000, 2000, ...; a new status goes at the end of its type group unless position is given. Status and list structure changes refuse an archived list or project, and createStatus/updateStatus check type and dashboardCategory against the enums before the transaction.
