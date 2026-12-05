---
name: 'Status and project writes lock a parent row'
description: 'createStatus/updateStatus/deleteStatus lock the list row, createProject locks the workspace row; how tests assert it'
metadata:
  type: project
  modified: 2026-12-05
---

lib/services/status-service.ts runs create, update and delete of a status in one transaction that first does SELECT ... FOR UPDATE on the list row. createProject (lib/services/project-create-service.ts) locks the workspace row first, the same row the task and member limit gates lock. Tests assert the lock through dbState.selectLog in test/authz-mock.ts (table, lock mode, inTx per select). Why: the rules (unique name, next orderIndex, last CLOSED status, no tasks on the status) are checks against sibling rows, so parallel calls need to take turns. How to apply: a new status or project write path must take the same lock first; mocked-select queues need one extra entry for the lock select.
