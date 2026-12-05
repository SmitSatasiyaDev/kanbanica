---
name: 'MCP server tests: mock new services with orig spread'
description: 'How lib/mcp/server.test.ts and app/api/mcp/route.test.ts mock services, and where tool counts live'
metadata:
  type: project
  modified: 2026-12-05
---

lib/mcp/server.ts imports task-link-service, tag-service and task-list-service, which evaluate drizzle columns at load (effectiveTaskSpaceId in task-link-service). In lib/mcp/server.test.ts and app/api/mcp/route.test.ts, mock services with `async (orig) => ({ ...(await orig()), fn: mock })`, and keep `effectiveTaskSpaceId` by spreading the original task-context module. A factory that lists only some exports fails at import with "No export is defined on the mock". Why: a plain factory for task-context broke route.test.ts after Task 6 added task-link-service. Tool counts (40 after 0.12.0) are asserted in three places: the list test in lib/mcp/server.test.ts, and two toHaveLength checks in app/api/mcp/route.test.ts; also the WRITE_CALLS and read-only tables in server.test.ts must list every write tool. A get_task fixture needs links and externalLinks, or the tool answers the generic error. TS target here is below ES2018: no named regex groups (biome wants them; use no capture groups instead).
