---
name: 'Checking a local instance in BrowserOS'
description: 'Cookie collisions and setup steps when rendering this app on localhost'
metadata:
  type: reference
  modified: 2026-12-05
---

BrowserOS shares cookies across localhost ports, so another agent's app on a different port can overwrite the session cookie and sign you out mid-check. Sign in again before assuming a regression. A fresh instance needs the setup wizard (theme, admin account, Skip services, workspace, first project). MCP is on by default; to test it off, insert an integration_settings row with id default and mcp_enabled false. Why: it cost a confusing logout during the Agents settings page check.
