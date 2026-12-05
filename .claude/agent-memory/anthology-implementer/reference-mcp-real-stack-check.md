---
name: 'Real MCP check: local Postgres plus next dev in Docker'
description: 'How to run the app and call MCP tools over HTTP without a seed script'
metadata:
  type: reference
  modified: 2026-12-05
---

Recipe that worked (2026-12-05): put Postgres 17 and the app on one user-defined Docker network. App container: node:26-bookworm-slim with the worktree and its own node_modules volume mounted, env DATABASE_URL, APP_SECRET (32+ chars) and APP_URL, command node_modules/.bin/tsx scripts/migrate.ts then node_modules/.bin/next dev -p 3000 (no global pnpm needed). Seed with plain SQL through psql: user, workspace (created_by), workspace_member (OWNER, ACTIVE), api_token (SHA-256 hex of the kbn_ token, scope write, workspace_id). integration_settings needs no row: mcp_enabled defaults to true. Call tools with curl POST of a JSON-RPC tools/call to /api/mcp with Authorization Bearer and Accept application/json plus text/event-stream; the reply is one SSE data line. Tables: list_status (order_index, role), rate_limit_counter (key mcp:create:<userId>). Why: it checks real SQL paths the mocked tests cannot, such as the externalRef unique race and cursor pages. Cleanup: remove both containers, the network, and the dangling anonymous Postgres volume; the first postgres:17 pull took over 3 minutes.
