---
name: 'Waiting queue is derived from activity_log, decided in SQL'
description: 'How lib/services/waiting-queue.ts decides who a task waits on, which status paths feed it, and how to test its SQL'
metadata:
  type: project
  modified: 2026-12-05
---

The waiting-on-owner queue (lib/services/waiting-queue.ts) is derived, not stored, and decided in SQL: candidates are live tasks in a list_status with role waiting_on_owner AND (person is a task_assignee OR the latest status_changed row whose meta->>to equals the task status_id has user_id = person, agent_id not null or meta source = mcp, and no task_moved row of the task is newer). Movers (selectDistinctOn) only supply since and movedBy; count runs the candidate select alone. Why: no migration in 0.13.0; every setTaskStatus/bulkUpdateStatus logs status_changed with meta.to.

A list move (moveTask/bulkMoveTasks) logs task_moved and no status_changed, so a newer task_moved ends agent attribution (ruling F2); the card then stays only for human assignees with since = updated_at. Create/duplicate/import log nothing, so they behave the same. activity_log.meta is json (not jsonb); ->> works.

Testing: the shared test/authz-mock.ts db has no selectDistinctOn, so waiting-queue.test.ts carries a local db mock (select and selectDistinctOn share one queue: membership, candidates, movers, tags) and asserts SQL by rendering where/orderBy with PgDialect. Behavior is checked by lib/services/waiting-queue.pg.test.ts, skipped unless WAITING_QUEUE_PG_TEST=1 and DATABASE_URL: start postgres:16 on a private docker network, connect the test container, run pnpm db:migrate:prod, then run the file. Raw SQL aliases (activity_log wl) are written as literal text because drizzle renders an aliased table in an sql template without its real name.

Docker: concurrent agents sharing the kanbanica_node_modules volume can race on pnpm install; use a per-task volume (kanbanica-13t<N>-node-modules) and one long-lived sleep container per worktree.
