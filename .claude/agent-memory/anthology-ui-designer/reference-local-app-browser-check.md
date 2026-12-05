---
name: 'Checking a local instance in BrowserOS'
description: 'Cookie collisions, setup and viewport steps when rendering this app on localhost'
metadata:
  type: reference
  modified: 2026-12-05
---

BrowserOS shares cookies across localhost ports, so another agent's app on a different port can overwrite the session cookie and sign you out mid-check. Sign in again before assuming a regression. A fresh instance needs the setup wizard; to skip it, insert integration_settings (id default, password_signup_enabled true) by SQL, sign users up with POST /api/auth/sign-up/email (Origin header set), sign in from the page with fetch to /api/auth/sign-in/email, then seed workspace, workspace_member, space, space_member, list, list_status, task rows by SQL (docker cp a seed file into the postgres container and run psql -f). MCP is on by default. A throwaway dev stack needs no image build: postgres:16 plus node:26-bookworm-slim running pnpm db:migrate:prod, then pnpm exec next dev --turbopack -H 0.0.0.0 with the worktree mounted and a published port. Set widths with page.cdp Emulation.setDeviceMetricsOverride (1440 or 390); screenshots with scale device and a size cap are readable. The app scrolls inside the main element, not the window. Dark mode is the dark class on the html element. A keyboard focus check: focus the previous element, page.press Tab, read getComputedStyle boxShadow. Why: each cost a confusing detour during the Agents page and task surface checks.
