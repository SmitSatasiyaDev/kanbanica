---
name: 'Throwaway dev stack: new route folders need a restart'
description: 'A route folder added after the dev server started 404s on the Docker bind mount until the app container restarts'
metadata:
  type: reference
  modified: 2026-12-06
---

In the throwaway compose stack, a page.tsx in a new folder created after next dev started returns the 404 page; docker restart on the app container fixes it (edits to existing files hot-reload fine). A restart also drops the session cookie sometimes, so sign in again with a page fetch inside the same run script as the screenshot. Reverting a temporary allowedDevOrigins edit in next.config.mjs while the server runs makes the page stop hydrating (buttons disabled, clicks do nothing) until the file has the edit again, so revert it only after the last check. Why: each cost a detour during the Orbit shell render check.
