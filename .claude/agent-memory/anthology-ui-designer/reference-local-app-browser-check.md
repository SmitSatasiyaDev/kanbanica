---
name: 'Checking a local instance in BrowserOS'
description: 'Cookie collisions, viewport resizing and setup steps when rendering this app on localhost'
metadata:
  type: reference
  modified: 2026-12-05
---

BrowserOS shares cookies across localhost ports, so another agent's app on a different port can overwrite the session cookie and sign you out mid-check. Sign in again before assuming a regression (POST /api/auth/sign-out then /api/auth/sign-in/email from evaluate_in_page works when the form is awkward). A fresh instance needs the setup wizard (theme, admin account, Skip services, workspace, first project). MCP is on by default; to test it off, insert an integration_settings row with id default and mcp_enabled false. Resize for 1440/1024/768/390 with the run tool: page.cdp("Emulation.setDeviceMetricsOverride", JSON string of width, height, deviceScaleFactor, mobile), and clear it afterwards. In this session snapshot/read tool results showed only a byte count, so read page text through run (page.snapshot().text) or evaluateInPage. Why: each cost time during the Agents settings and fix-wave checks.
