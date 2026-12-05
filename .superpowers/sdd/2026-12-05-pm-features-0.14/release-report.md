# 0.14.0 release report

Branch `wt-14-release`, from `feat/pm-integrations` at 027417f (contains origin/main = v0.13.0 at 8b47350; `package.json` read 0.13.0; newest migration `0047_pm_integrations.sql`). Pushed. PR: https://github.com/stack256org/kanbanica/pull/61 (not merged).

This report is in the worktree copy of `.superpowers` (committed on the branch), because the shared-checkout path is not writable from the worktree. Copy it to the lead's folder if you want it there.

## Commits

- fb7f20b `Kanbanica 0.14.0`: `package.json` 0.14.0, `CHANGELOG.md` (`## [0.14.0] - 2026-12-05`, the UTC date at commit time), README image tag (`docs:sync`), `CLAUDE.md`, `DEPLOYMENT.md`.
- 304f4dd `chore(superpowers): 0.14.0 plan ledger and review records`: plan plus all of W (63 new files; the files already tracked on the branch were kept, `cp -Rn`).
- 5d8f648 `chore(memory): release check notes for 0.14.0`: two implementer notes (remote pg and build recipe; scrub note updated).
- One more commit adds this report.

## What changed

- CHANGELOG: the task-13-report text with the brief's corrections: `GITHUB_WEBHOOKS_ENABLED` in the upgrade notes; the Fixed line (progress bar fill, filter chips' remove buttons on small screens); Dialog `m-0`, the On/Off and restart-required badges and tap targets kept; templates also apply to subtasks; the create dialog's subtask mode ("More options", automatic open on a refused quick subtask); the web Add subtask fields; 3:1 form-control borders; filled red GitHub remove confirmation; archived list/project webhook behavior; merge fallback to the first closed non-cancelled status. The lock sentence says the exclusive lock on `task` grows with the task count.
- CLAUDE.md: new section "Epics, Card Templates, Token Scopes and GitHub", checked against the merged code (function and file names, webhook check order, 8-day prune, 7-day stale window, 49 tools, `lib/token-scopes.ts`); MCP rules (token scopes; `archive_task` and `unarchive_task` replace the "only `delete_status`" text); Custom Fields (`queryFieldDefinitions()` now in `lib/services/custom-field-service.ts`); Database, Auth, Account Deletion and Integrations one-liners; Feature Docs table (task model row and `docs/git-integration.md`); the card templates bullet says Enforce also applies to subtasks and the web `createSubtask` takes `description`, `priority`, `dueDateEnd`, `assigneeIds`; the GitHub bullet has the archived-list and merge-target rules.
- DEPLOYMENT.md: "### Upgrading to 0.14.0 (migration 0047, PM integrations)" after the 0.13.0 section. The lock bullet says the `ACCESS EXCLUSIVE` lock on `task` is held across three passes over the table (index build, self foreign key, CHECK), so the pause grows with the row count; run with the app stopped; retry after a lock-timeout failure. Checked against `0047_pm_integrations.sql`.

## Checks (remote build host, `node:26-bookworm-slim`, `pnpm@12.15.0`)

- `pnpm typecheck`: clean.
- `pnpm lint:tokens`: clean.
- `pnpm test`: 255 files passed, 7 skipped (the opt-in pg files); 4830 tests passed, 17 skipped; no failures.
- `pnpm docs:check`: "README's image-tag block is already in sync with package.json."
- Opt-in pg tests on a throwaway `postgres:16` after `pnpm db:migrate` from an empty database, with the CI-style JSON report check that nothing was skipped: `WAITING_QUEUE_PG_TEST` 1 passed; `ACTIVITY_REDACTION_PG_TEST` 1; `CARD_TEMPLATE_PG_TEST` 1; `CUSTOM_FIELD_PG_TEST` 1; `EPIC_PG_TEST` 1; `GIT_BINDING_PG_TEST` 4; `GIT_EFFECTS_PG_TEST` 8. These are all seven `*_PG_TEST` flags in the tree, the same seven as the CI migrations job: 17 tests passed, 0 failed, 0 skipped.
- `pnpm db:generate`: "No schema changes, nothing to migrate"; the `db/migrations` tree hash is unchanged.
- `pnpm build` with the CI build env (placeholder `DATABASE_URL` and `APP_SECRET`, `NEXT_TELEMETRY_DISABLED=1`, no `APP_URL`): exit 0. The expected `ECONNREFUSED` auth-startup lines print during the build (no database at build time).
- Cleanup: the postgres container and network were removed by the script's trap; the remote copy and the `-nm` volume are removed. The build left root-owned `.next` files, so the helper's `--clean` could not delete the remote copy, and I removed that folder with a `docker run` as root. Nothing remains on the host for this worktree. On the Mac host I ran only git, gh and docker (`docs:sync` and `docs:check` in a node container), plus ssh and the helper script.

## Scrub results

- Home paths: 10 files in W rewritten with `~/` (review and report files, `dispatch-common.md`).
- Host names: `progress.md` (two build host names) rewritten to `<build-host>`. The third private host name from the brief was not found.
- `release-brief.md` line 21 spelled out the scrub grep and matched itself; reworded so the grep does not match.
- Author email: `merge-3a6a27d-cc.diff` line 3 held the git author address (the commit hook rejects it); replaced with `Author: (git config author)`.
- The brief's grep still prints 30 lines. All 30 are the pg-boss queue code in saved diffs and text: the worker queue file name in file lists and diff headers, the queue instance's schedule and send calls, and a source-text regex in a test. They are in `task-8-report.md`, `task-8-brief.md`, the plan (line 1073), `final-be-rest.diff` and three `review-*.diff` files. The server name appears nowhere. I did not rewrite them, because that would corrupt the saved diffs. The decision is yours: say so if you want a mechanical rewrite anyway. With those matches excluded the grep prints nothing.
- `.claude/agent-memory` as committed on the branch: no home paths, host names, `APP_SECRET=` values, `kbn_` tokens or passwords. Only setting names ("password_signup_enabled", "--password-stdin") match the word `password`. My two new notes pass the same grep.
- `.superpowers` holds placeholder values only (the CI `APP_SECRET` placeholder; fake `kbn_` strings in older review diffs). Nothing real.

## Concerns and follow-ups

- Project map: `.claude/memory/reference-project-map.md` is not in agent worktrees (and `.claude/` is git-ignored), so I did not edit it. Lines for the lead:
  - `docs/git-integration.md` is the GitHub integration spec (setup, card keys, effects table, security, response codes, troubleshooting). `docs/mcp.md` §17 is the 0.14.0 section (scopes, six tools, templates, custom fields, epics). `docs/task-model.md` holds Epics, Card keys, Card templates and the 0047 migration.
  - Cleanup duty: a new MCP tool updates the scope map table in `docs/mcp.md` §17.2, the tool table in `docs/mcp-user-guide.md`, and the count (49 today) in `docs/mcp.md`, the guide, `CLAUDE.md` and the CHANGELOG.
  - `doneStatus(db, listId, { excludeCancelled })` in `lib/status-landing.ts` is the webhook's merge target. `requireWorkspaceAdminPage` and `requireSpaceSettingsPage` in `lib/page-guards.ts` return the session they read.
  - Task 10 map lines: `cardEpicFields`, `distinctEpicIds`, `loadCardKeyPrefix`, `EpicMember.projectName`.
- `app/actions/sprint.ts` "mark all done" still calls `doneStatus` without `excludeCancelled`, by ruling (it matches `complete_task`).
- The CHANGELOG heading date is 2026-12-05 (the UTC clock when I committed). If the release ships on a later day, change the date in `CHANGELOG.md`.
- The tool-count text in the CHANGELOG and CLAUDE.md (49) matches `lib/mcp/server.ts` (49 `define(` calls) and `TOOL_SCOPES` in `lib/mcp/server.test.ts`.
