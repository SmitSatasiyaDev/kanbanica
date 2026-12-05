---
name: 'Changelog lists only changes since the last released version'
description: 'Fixes to code that never shipped (added earlier in the same unreleased branch) do not go in CHANGELOG Fixed; check main for the bug before listing it'
metadata:
  type: feedback
  modified: 2026-12-05
---

CHANGELOG sections describe what changed for someone on the previous release. A bug introduced and fixed inside the same unreleased branch never reached users, so it does not belong under Fixed. Check the claim against the released base (for example `git show main:<file>`) before writing a Fixed bullet. Why: the 0.9.0 brief listed a workspaceId form-data override fix that only existed in unreleased code on the branch; main never had it. How to apply: when a brief lists a fix, confirm the buggy code exists on main; if not, leave it out and name it under Open questions in the report.
