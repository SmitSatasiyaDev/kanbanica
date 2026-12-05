---
name: 'Shared db mock .returning() always resolves empty; claim-style writes need an in-file fake'
description: 'test/authz-mock.ts writes resolve [] on returning(); services that branch on returned rows (claim, takeover) need their own db fake plus a real Postgres check'
metadata:
  type: project
  modified: 2026-12-05
---

test/authz-mock.ts dbMock records writes but every .returning() resolves []. A service that decides on the returned rows (lib/services/git-binding-service.ts claimDelivery: insert onConflictDoNothing, then a takeover update) cannot be tested with it. Build a small db fake inside the test file with a returning queue, a select queue, and where/set capture, then render recorded where clauses with PgDialect and assert the SQL text and params. Why: the mock hides true/false outcomes of conflict handling, and the 0.14.0 binding service needed them. How to apply: also run the real statements once on a throwaway postgres:16 (parallel connects, parallel claims) and delete the temp test afterwards; row-lock claims such as the 20-binding cap only show under real concurrency.
