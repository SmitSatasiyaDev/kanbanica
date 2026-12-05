---
name: 'Checking a local instance in BrowserOS'
description: 'Cookie collisions, setup, viewport resizing and seeding steps when rendering this app on localhost'
metadata:
  type: reference
  modified: 2026-12-05
---

BrowserOS shares cookies across localhost ports, so another agent's app on a different port can overwrite the session cookie and sign you out mid-check. Sign in again before assuming a regression (POST /api/auth/sign-out then /api/auth/sign-in/email from evaluate_in_page works when the form is awkward). A fresh instance needs the setup wizard (theme, admin account, Skip services, workspace, first project). MCP is on by default; to test it off, insert an integration_settings row with id default and mcp_enabled false. Resize for 1440/1024/768/390 with the run tool: page.cdp("Emulation.setDeviceMetricsOverride", JSON string of width, height, deviceScaleFactor, mobile), and clear it afterwards. In this session snapshot/read tool results showed only a byte count, so read page text through run (page.snapshot().text) or evaluateInPage. Why: each cost time during the Agents settings and fix-wave checks.

To skip the setup wizard, insert integration_settings (id default, password_signup_enabled true) by SQL, sign users up with POST /api/auth/sign-up/email (Origin header set), sign in from the page with fetch to /api/auth/sign-in/email, then seed workspace, workspace_member, space, space_member, list, list_status, task rows by SQL (docker cp a seed file into the postgres container and run psql -f). A throwaway dev stack needs no image build: postgres:16 plus node:26-bookworm-slim running pnpm db:migrate:prod, then pnpm exec next dev --turbopack -H 0.0.0.0 with the worktree mounted and a published port. Screenshots with scale device and a size cap are readable. The app scrolls inside the main element, not the window. Dark mode is the dark class on the html element. A keyboard focus check: focus the previous element, page.press Tab, read getComputedStyle boxShadow. Why: each cost a confusing detour during the Agents page and task surface checks.
