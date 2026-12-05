---
name: 'SDD briefs and plans live in the main checkout, untracked'
description: 'Task briefs, implementer reports and plan rulings are in the main checkout .superpowers folder, not in agent worktrees'
metadata:
  type: reference
  modified: 2026-12-05
---

The .superpowers folder (sdd briefs, task reports, plans with the numbered Rulings) is untracked, so an agent worktree has at most a few files of it. Read the brief, reports task-N-report.md, progress.md and the plan named in plan-path from the main checkout. Why: a brief says "Rulings 1-10" without repeating them; the text is in the plan file. How to apply: before writing docs for an SDD task, read the plan Rulings and every earlier report, then verify each claim in the code.
