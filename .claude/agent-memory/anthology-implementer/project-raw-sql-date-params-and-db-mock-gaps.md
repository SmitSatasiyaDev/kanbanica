---
name: 'Raw sql Date params fail on postgres-js; mocks do not catch it'
description: 'Binding a Date inside a sql template (not a column) throws on postgres-js; mocked db tests miss it, so verify new queries on a real Postgres'
metadata:
  type: project
  modified: 2026-12-05
---

In lib code, comparing a sql`...` expression (for example coalesce(a, b)) to a Date binds a raw Date. postgres-js rejects it with ERR_INVALID_ARG_TYPE. Column comparisons (lt(col, date)) are fine because Drizzle serializes them to ISO strings. Pass cutoff.toISOString() for sql-expression comparisons. Why: lib/agent-session-sweep.ts shipped this bug past a green mocked test and was only caught by running it on a throwaway postgres:16 (network + container, migrate with pnpm exec tsx scripts/migrate.ts). How to apply: any new query that mixes sql templates with Dates or uses correlated subqueries should be run once against a real Postgres, and tests that render SQL with PgDialect can assert no param is a Date.
