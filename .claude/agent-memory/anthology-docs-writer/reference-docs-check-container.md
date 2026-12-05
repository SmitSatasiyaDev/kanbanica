---
name: 'Running pnpm docs:check without pnpm'
description: 'docs:check is a plain node script; run it in a node container with only the worktree mounted'
metadata:
  type: reference
  modified: 2026-12-05
---

scripts/sync-readme.mjs --check only reads package.json and README.md. Run it with: docker run --rm --name <app>-test-<worktree> -v <worktree root>:/w -w /w node:26-bookworm-slim node scripts/sync-readme.mjs --check. It needs no pnpm install, so the full pnpm install in the Docker recipe is not needed for this check.
