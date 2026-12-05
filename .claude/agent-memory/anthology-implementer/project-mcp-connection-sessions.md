---
name: 'MCP connection sessions ride on a route-issued Mcp-Session-Id'
description: 'How agent sessions get identity: stateless transport ignores the header, the route signs and verifies it'
metadata:
  type: project
  modified: 2026-12-05
---

The MCP route keeps the stateless transport (new server per request). In stateless mode the SDK transport never validates Mcp-Session-Id and never issues one, so app/api/mcp/route.ts adds the signed id to the initialize response itself and verifies it on tools/call and DELETE (lib/agent-sessions.ts). The SDK client stores the header from any POST response and sends it on every later request (client/streamableHttp.js), which route.test.ts pins with the real client.
Why: sessions must need no model action and no new credential; a forged id must just run as the token.
How to apply: tools that manage the session (start_session, end_session) set sessionAdmin in lib/mcp/server.ts so they do not stamp first_write_at; every other write tool does, via define(). A new write tool needs nothing extra, but add it to WRITE_CALLS in lib/mcp/server.test.ts or the coverage test fails.
