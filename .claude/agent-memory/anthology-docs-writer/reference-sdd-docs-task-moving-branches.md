---
name: 'SDD docs task: task branches keep moving during fix rounds'
description: 'Re-fetch and re-read each task branch tip before finishing; implementer fix rounds change code, migrations and rulings after the docs brief is written'
metadata:
  type: reference
  modified: 2026-12-06
---

In a multi-task SDD release, the docs task starts while other tasks are still in fix rounds. A task branch can gain a migration or change an action signature in minutes (0.15.0: the channel upload fix added migration 0048 after the brief said no migration; the Task 3 login form gained an admin note). Why: docs written from the first read went stale within the hour. How to apply: run git fetch, then git log --format with times on every task branch and origin/<feature branch> before the final commit; merge the feature branch into the docs branch with git merge --no-edit; read the latest task-N-report.md from the branch (git show <branch>:path) for the docs notes; reread code with git show <branch>:path. The slop gate also refuses a paragraph with a dense run of three-item lists, so list test coverage in prose.
