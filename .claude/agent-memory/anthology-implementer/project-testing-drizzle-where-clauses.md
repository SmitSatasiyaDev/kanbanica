---
name: 'Assert SQL guards by rendering the where clause'
description: 'The shared db mock never evaluates WHERE; spy on and() and render with PgDialect to assert guards'
metadata:
  type: project
  modified: 2026-12-05
---

To pin SQL-only guards (Trash filter, project scope, time windows) in a service test, mock drizzle-orm so and/inArray are spies that still call the real builders, then render each recorded and() result with new PgDialect().sqlToQuery(result) from drizzle-orm/pg-core and assert on .sql and .params. See lib/services/agents-overview.test.ts. Why: test/authz-mock.ts feeds select rows from a queue and ignores where, so a dropped notDeleted() would otherwise pass. Timestamp params render as ISO strings. How to apply: keep one and() per query so the call order maps to the query order. For real-SQL checks (group by, correlated subqueries, partial indexes) run a throwaway postgres:16 container on its own docker network, apply scripts/migrate.ts, seed with raw SQL, and delete the temp test afterwards.
