# Task 5 report: Statuses picker in the create-project dialog

Status: DONE_WITH_CONCERNS. Commit e3f68bf on branch worktree-agent-aaab660eda93f0713.

Changes: components/workspace/create-space-modal.tsx (CopyStatusSource export, copySources prop, Statuses field, hint, copyStatusesFrom on submit, reset), components/workspace/workspace-shell.tsx (builds copySources from spaces).

Checks (Docker, --rm): lint:tokens clean. Biome on the 2 files: 111 findings baseline and after (existing backlog), no new ones. typecheck: only the expected TS2353 for copyStatusesFrom (Task 4 not in base).

Not done: rendered check (needs DB, Owner session, Task 4).

Concern: components/workspace-overview/quick-actions.tsx also renders CreateSpaceModal and has no project list. Required prop broke typecheck there, so copySources is optional (default []); the field is hidden in that dialog. Lead decides: keep, or feed sources there.
