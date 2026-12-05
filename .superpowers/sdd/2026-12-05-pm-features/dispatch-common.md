# Common rules for every 0.12.0 implementer

Repo: ~/Desktop/Projects/kanbanica. Plan: `.superpowers/plans/2026-12-05-pm-features.md`. Workspace: `.superpowers/sdd/2026-12-05-pm-features/`. These are untracked in your worktree, so read them by their absolute path in the main checkout.

## Setup
- In your worktree, run `git checkout -b wt-pm-task<N> feat/pm-card-model` first. That branch holds 0.11.0 (with 0.10.0) plus Task 1 (2092b75).
- Follow the implementer contract: ~/.claude/plugins/cache/anthology/anthology-superpowers/0.2.4-a55b4aba2efa/skills/subagent-driven-development/implementer-prompt.md

## Read first (your requirements)
1. Your brief: `task-<N>-brief.md` in the workspace. It is your requirements, and it gives the exact values to use verbatim.
2. The "## Preflight rulings" section at the end of the plan, plus each finding it tags for your task in the workspace's `preflight.md`. Where a ruling conflicts with the brief, the ruling wins.
3. `task-1-report.md` in the workspace. It lists the exact interfaces Task 1 exported. Use them; don't redefine them.
4. The plan's "## Design decisions (Rulings)", "## Global Constraints" and "## Review Focus" sections (lines 56-320). Don't read other tasks.

## Task 1 facts
- `role` already flows through `statusColumns`, `statusSeedsFromProject` and `StatusView`.
- `createStatus` writes `role: null`. Role validation (F13) is Task 2's job.
- 0046 carries its own `SET LOCAL lock_timeout`.
- `pickLandingStatus` and `pickDoneStatus` are pure, in `lib/status-templates.ts`.

## Project rules (CLAUDE.md)
- Logic lives in `lib/services/*` with an `Actor`. Access goes only through the `lib/services/actor-access.ts` wrappers.
- Every `task` read ANDs `notDeleted()`.
- Every task-creating path calls `requireTaskCapacity` first.
- Every mutation calls `refreshWorkspace`.
- Non-web activity logs use `withActorSource`.
- Location comes from `resolveTaskContext`; never trust caller ids.
- Web actors' behaviour and select order stay unchanged unless the brief says otherwise.
- No new migration: 0046 is the release's only migration. If you must change the schema, edit 0046 and its snapshot; `pnpm db:generate` must then report no changes. Say so in your report.

## Checks
Run in Docker, mounting only your worktree, with no host installs:
`docker run --rm -v "$PWD":/w -v kanbanica_node_modules:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && pnpm typecheck && pnpm lint:tokens && pnpm test'`
- Write each test first and watch it fail.
- Biome on the files you touch: no new findings.

## Finish
- Commit with the git config author only: no Co-Authored-By, no "Generated with", no mention of AI. Don't push.
- Never dispatch subagents.
- Write the full report to `.superpowers/sdd/2026-12-05-pm-features/task-<N>-report.md` in your worktree. Include the exact interfaces you export for later tasks (Task 6 MCP wiring and the UI tasks).
- Reply only with: status, commits, a one-line test summary, and concerns.

- Remote host (optional, the owner allows it): if your dispatch names a remote build host, you may run the Docker checks and preview stacks there. Read /tmp/kbn-mcp/remote-note.txt. Never write the host name into a repo file.
