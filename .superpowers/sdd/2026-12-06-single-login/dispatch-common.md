# Common rules for every 0.15.0 agent

Repo: ~/Desktop/Projects/kanbanica. Plan: `.superpowers/plans/2026-12-06-single-login.md`. Workspace: `.superpowers/sdd/2026-12-06-single-login/`. The plan and workspace files may be missing from your worktree, so read them by absolute path in the main checkout. You can't write there from a worktree: write your report at the same relative path inside your worktree, commit it, and the lead copies it.

## Setup
- In your worktree, first run `git checkout -b wt-15-task<N> <base>`, using the base your dispatch names.
- Follow the implementer contract at `~/.claude/plugins/cache/anthology/anthology-superpowers/0.2.5-3b3ffa3bce47/skills/subagent-driven-development/implementer-prompt.md`. Do not dispatch subagents, and do not spawn a reviewer.

## Read first (your requirements)
1. Your brief: `task-<N>-brief.md` in the workspace. It is your requirements, with the exact values to use verbatim.
2. From the plan, read "## Design decisions (Rulings)", "## Global Constraints", "## Review Focus" and "## Lead rulings on the open questions". Where a lead ruling conflicts with the brief, the ruling wins. Don't read other tasks.
3. Earlier tasks' reports (`task-<M>-report.md`) give the exact interfaces they export. Use those interfaces; never redefine them. Where an interface you need has not merged yet, code against the plan's published signature with a `// SWAP(task-<M>)` stand-in in your own files, and list each stand-in in your report.

## Project rules (CLAUDE.md)
- Every admin page and route keeps the live admin check: role and ban are re-read from the database.
- UI uses only the `components/ui/` primitives and daisyUI tokens, `rounded-xl` surfaces and `rounded-md` controls. Copy says "project", never "space". Never use `window.confirm`.
- Every mutation calls `refreshWorkspace` where the rule applies. Storage files are deleted before their rows.
- Secrets are never logged and never printed. Don't touch `.env`.
- No open redirects: return paths are same-origin, path-only and validated.

## Checks
- Run checks in Docker, mounting only your worktree. Use your own node_modules volume (`kanbanica-15t<N>-nm`) and no host installs:
  `docker run --rm -v "$PWD":/w -v kanbanica-15t<N>-nm:/w/node_modules -w /w node:26-bookworm-slim bash -c 'npm i -g pnpm@12.15.0 >/dev/null 2>&1 && pnpm install --frozen-lockfile >/dev/null && timeout 900 pnpm vitest run <your test files> && pnpm typecheck && pnpm lint:tokens'`
- While working, run only your own tests plus typecheck. CI runs the full suite on the PR.
- Remove your volume and containers when done.
- Write each test first and watch it fail.
- UI tasks: render-check every changed page in BrowserOS Neo. Use light and dark themes, at 1440 and 390 wide. Run a throwaway stack in Docker, as earlier UI tasks did; read `.claude/agent-memory/anthology-ui-designer/` for the recipe.

## Finish
- Commit using the git config author only: no Co-Authored-By, no "Generated with", no mention of AI. Don't push.
- Report to `task-<N>-report.md`: commits, files, test commands with results, interfaces you export, deviations, and anything the docs task must say.
- Return only: status, the head commit, a one-line test summary, and any concerns.
