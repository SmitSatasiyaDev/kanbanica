---
name: 'Waiting queue is derived from activity_log status_changed rows'
description: 'How lib/services/waiting-queue.ts decides who a task waits on, which status paths feed it, and how to test its SQL'
metadata:
  type: project
  modified: 2026-12-05
---

The waiting-on-owner queue (lib/services/waiting-queue.ts) is derived, not stored: candidates are live tasks in a list_status with role waiting_on_owner; a task is in person P queue when P is a human assignee or the latest status_changed row whose meta->>to equals the task current status_id has user_id = P and (agent_id set or meta source = mcp). Why: no migration in 0.13.0, and every status write already logs status_changed with meta.to.

Gaps by design: moveTask/bulkMoveTasks log task_moved (no to), and createTask/duplicate/import log nothing, so those tasks get since = task.updated_at and are only in the queue of human assignees. activity_log.meta is json (not jsonb); ->> works on it.

Testing: the shared test/authz-mock.ts db has no selectDistinctOn, so waiting-queue.test.ts carries a local db mock whose select and selectDistinctOn share one queue (membership, candidates, movers, tags, in that order) and asserts SQL by rendering where/orderBy with PgDialect. The real SQL was checked once against postgres:16: start the container on a private docker network, connect the test container, run pnpm db:migrate:prod with DATABASE_URL, and run a throwaway vitest file with the real @/lib/db (delete it afterwards).

Docker: concurrent agents sharing the kanbanica_node_modules volume can race on pnpm install; use a per-worktree node_modules volume and one long-lived sleep container per worktree for repeated runs.
