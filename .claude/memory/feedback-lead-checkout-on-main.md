---
name: 'Keep the lead''s main checkout on main'
description: 'Owner 2026-12-06: the repo-root checkout stays on main; feature work lives in worktrees, records reach main scrubbed via PRs'
metadata:
  type: feedback
  modified: 2026-12-06
---

The repo-root checkout must stay on main and be pulled after each merge. Feature work happens in agent worktrees. SDD records are written in the root checkout and reach main scrubbed through PRs. Why: on 2026-12-06 the root checkout was still on an old 0.11 branch, so 191 files already on main (many as scrubbed copies) showed as uncommitted, and the owner asked why. How to apply: after each release or records PR merges, delete the local copies main now holds, git checkout main, git pull --ff-only, and confirm git status is clean. Never commit the unscrubbed local originals over main's scrubbed copies. Related: [[feedback-commit-superpowers]], [[reference-project-map]].
