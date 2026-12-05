---
name: 'Raw sql params fail on postgres-js (Date, array); mocks do not catch it'
description: 'Binding a Date or a JS array inside a raw sql template throws on postgres-js; mocked db tests miss it, so verify new raw queries on a real Postgres'
metadata:
  type: project
  modified: 2026-12-05
---

In lib code, comparing a sql expression (for example coalesce(a, b)) to a Date binds a raw Date. postgres-js rejects it with ERR_INVALID_ARG_TYPE. Column comparisons (lt(col, date)) are fine because Drizzle serializes them to ISO strings. Pass cutoff.toISOString() for sql-expression comparisons. A JS array bound in a raw sql template (ANY($ids)) does not bind as an array either: build the list with sql.join(ids.map((id) => sql`${id}`), sql`, `) and write IN (...), as restoreTasks in lib/trash.ts does. Why: lib/agent-session-sweep.ts shipped the Date bug past a green mocked test and was only caught on a throwaway postgres:16; the restoreTasks ref-clearing CTE (0.12.0) was checked the same way, by applying db/migrations/*.sql with psql in a postgres:16 container mounted read-only and running the statement with literal ids. How to apply: any new query that mixes sql templates with Dates or arrays, or uses correlated subqueries and CTEs, should be run once against a real Postgres, and tests that render SQL with PgDialect can assert the params list.
