---
name: 'feedback-reviewers-no-host-commands'
description: 'Reviewer briefs must forbid running pnpm/biome/node on the host; a reviewer ran pnpm in the main checkout and started a host install'
metadata:
  type: feedback
  modified: 2026-12-05
---

In Kanbanica reviews (2026-12-05) a read-only reviewer ran `pnpm exec biome check` from the main checkout; pnpm began installing node_modules on the host, against the no-host-installs rule. The lead deleted the partial node_modules.

**Why:** reviewers inherit no Docker habit; a lint check looks harmless but pnpm installs first.

**How to apply:** every reviewer and re-reviewer brief says: do not run pnpm, node, biome or any package manager on the host; if a tool check is needed, ask the lead or run it in Docker mounting only a worktree. Related: [[reference-project-map]].
