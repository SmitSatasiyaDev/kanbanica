---
name: 'Running pnpm docs:check without pnpm'
description: 'docs:check is a plain node script; run it in a node container with only the worktree mounted'
metadata:
  type: reference
  modified: 2026-12-06
---

scripts/sync-readme.mjs --check only reads package.json and README.md. Run it with: docker run --rm --name <app>-test-<worktree> -v <worktree root>:/w -w /w node:26-bookworm-slim node scripts/sync-readme.mjs --check. The node:26-bookworm-slim image has no corepack, so `pnpm docs:check` itself cannot run there; the script is the whole command. Do not mount a named volume at /w/node_modules: docker leaves an empty node_modules mount-point directory in the worktree (remove it with rmdir) and the check needs no install.
