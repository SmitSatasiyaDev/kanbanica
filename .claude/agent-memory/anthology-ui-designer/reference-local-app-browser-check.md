---
name: 'Checking a local instance in BrowserOS'
description: 'Cookie collisions, setup and viewport steps when rendering this app on localhost'
metadata:
  type: reference
  modified: 2026-12-05
---

BrowserOS shares cookies across localhost ports, so another agent's app on a different port can overwrite the session cookie and sign you out mid-check. Sign in again before assuming a regression. A fresh instance needs the setup wizard (theme, admin account, Skip services, workspace, first project); to skip it, sign up users with POST /api/auth/sign-up/email (Origin header set), then seed workspace, space, list, list_status and task rows by SQL. MCP is on by default; to test it off, set integration_settings.mcp_enabled false. A throwaway dev stack needs no image build: postgres:16 plus node:26-bookworm-slim running pnpm db:migrate:prod and pnpm dev:next with the worktree mounted. Set widths with page.cdp Emulation.setDeviceMetricsOverride (1440 or 390); screenshots with scale device come back full size. The app scrolls inside the main element, not the window, so scroll main before a screenshot. Dark mode is the dark class on the html element. Why: each cost a confusing detour during the Agents page checks.
