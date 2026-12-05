---
name: 'Custom field service: web path stays legacy, MCP path uses RETURNING'
description: 'Why setCustomFieldValue/deleteCustomFieldValue split on coerce: the shared dbMock returning() is always empty'
metadata:
  type: project
  modified: 2026-12-05
---

lib/services/custom-field-service.ts serves two callers. coerce:false (web wrappers in app/actions/custom-field.ts) keeps the pre-0.14 write: one id select, plain upsert/delete, always logs and refreshes, changed is always true. coerce:true (MCP) adds slug lookup and detects changed with INSERT ... ON CONFLICT DO UPDATE ... WHERE value IS DISTINCT FROM excluded.value RETURNING (and DELETE ... RETURNING). Why: test/authz-mock.ts dbMock makes .returning() resolve to [], so using RETURNING on the web path would read as "unchanged" and break app/actions/custom-field-scope.test.ts, which must stay as is. How to apply: do not unify the two paths unless that mock gets a returning that yields a row. coerce defaults to actor.source === "mcp". The service tests use their own small db stand-in so tests control RETURNING rows.
