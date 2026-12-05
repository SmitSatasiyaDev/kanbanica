---
name: 'list_tasks service builds subqueries as raw sql and renders the where in tests'
description: 'lib/services/task-list-service.ts: why assignee/tag filters are raw sql, how its test finds the task query, F6 defaults'
metadata:
  type: project
  modified: 2026-12-05
---

list_tasks (lib/services/task-list-service.ts) writes its assignee, agent-assignee and tag filters as raw sql templates, not db.select subqueries. Why: the shared test db mock feeds db.select from an ordered queue, so a builder subquery would eat a queued row and shift the page and batch loads. How to apply: keep filters as sql fragments; the test (task-list-service.test.ts) uses its own select chain that records where/orderBy/limit, finds the task query by the "task"."workspace_id" marker (context lookups also call limit), and renders where with PgDialect. F6 rule: statusRoles or externalRef given means no default OPEN/ACTIVE type filter; externalRef also includes subtasks unless includeSubtasks is false; archived stay out. Real-Postgres check: dump the rendered where and order, then run them through postgres-js sql.unsafe with the params on a migrated throwaway db to prove syntax and param typing.
