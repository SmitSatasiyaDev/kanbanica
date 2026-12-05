# Common rules for every 0.14.0 implementer

Repo: ~/Desktop/Projects/kanbanica. Plan: `.superpowers/plans/2026-12-05-pm-features-0.14.md`. Workspace: `.superpowers/sdd/2026-12-05-pm-features-0.14/`. These are untracked in your worktree, so read them by their absolute path in the main checkout.

## Setup
- In your worktree, run `git checkout -b wt-14-task<N> <base>` first, with the base your dispatch names (feat/pm-integrations or a commit on it). The build base is 0.13.0 in progress (feat/pm-agent-workflow), which already holds 0.11.0 and 0.12.0.
- Follow the implementer contract: ~/.claude/plugins/cache/anthology/anthology-superpowers/0.2.4-a55b4aba2efa/skills/subagent-driven-development/implementer-prompt.md

## Read first (your requirements)
1. Your brief: `task-<N>-brief.md` in the workspace. It is your requirements, with exact values to use verbatim.
2. The "## Preflight rulings" section at the end of the plan, plus each PF finding it or the scan tags for your task in the workspace's `preflight.md`. Where a ruling conflicts with the brief, the ruling wins.
3. Earlier tasks' reports (`task-<M>-report.md` in the workspace) for the exact interfaces they export. Use them; don't redefine them.
4. The plan's "## Design decisions (Rulings)", "## Global Constraints" and "## Review Focus" sections. Don't read other tasks.

## Project rules (CLAUDE.md)
- Logic lives in `lib/services/*` with an `Actor`. Access goes only through the `lib/services/actor-access.ts` wrappers.
- Every `task` read ANDs `notDeleted()`. Every task-creating path calls `requireTaskCapacity` first in its transaction.
- Every mutation calls `refreshWorkspace` (stated exceptions only). Non-web activity logs use `withActorSource`.
- Location comes from `resolveTaskContext`; never trust caller ids.
- Web actors' behaviour and select order stay unchanged unless the brief says otherwise.
- 0047 is this release's only migration (Task 1 owns it). If a later task must change the schema, it edits 0047 and its snapshot so `pnpm db:generate` reports no changes, and says so in its report.
- Secrets (webhook secrets, tokens) are never logged, returned after save, or written to a repo file.

## Checks
Run in Docker, mounting only your worktree, with your own node_modules volume (`kanbanica-14t<N>-node-modules`), never the shared one, and no host installs:
`docker run --rm -v "$PWD":/w -v kanbanica-14t<N>-node-modules:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && pnpm typecheck && pnpm lint:tokens && pnpm test'`
Remove the volume when done. Write each test first and watch it fail. Biome on the files you touch: no new findings beyond the repo's existing style noise.

## Finish
- Commit with the git config author only: no Co-Authored-By, no "Generated with", no mention of AI. Don't push. Committing your agent-memory notes (git add -f) is fine.
- Never dispatch subagents.
- Write the full report to `.superpowers/sdd/2026-12-05-pm-features-0.14/task-<N>-report.md` in your worktree and commit it. Include the exact interfaces you export for later tasks.
- Reply only with: status, commits, a one-line test summary, and concerns.

- Remote host (optional, the owner allows it): if your dispatch names a remote build host, you may run the Docker checks and preview stacks there. Read /tmp/kbn-mcp/remote-note.txt. Never write the host name into a repo file.
