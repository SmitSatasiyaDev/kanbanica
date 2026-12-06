# 0.15.0 release report (plan Task 9)

Branch `wt-15-release`, from `origin/feat/single-login` at c6d5df5. PR: https://github.com/stack256org/kanbanica/pull/64 (title "Kanbanica 0.15.0", base `main`, not merged, no attribution footer).

## Commits

- `7134b6d` Kanbanica 0.15.0: `package.json` 0.14.0 to 0.15.0, `CHANGELOG.md` section `## [0.15.0] - 2026-12-06` (UTC commit date), README image-tag block (`pnpm docs:sync`), new `app/(orbit)/orbit-nav-pages.test.ts`.
- `6d9a8fe` chore(superpowers): 0.15.0 plan ledger and review records (the two plan files and all of the workspace).
- This report, committed after the PR was opened (so the head moves by one commit).

## Confirmations

- `git merge origin/main` reported "Already up to date": the branch already contains `main` (v0.14.0 plus records). No conflict.
- `package.json` read 0.14.0 before the bump.
- The newest migration is `0048_channel_attachment_pending.sql`, the only new one since `main`. It holds `SET LOCAL lock_timeout = '5s'` and `ALTER TABLE ... DROP NOT NULL` only.
- `app/admin` does not exist.
- `pnpm db:generate` against a database migrated to 0048 changed no file under `db/migrations` (hash of the folder before and after was equal).

## Version and CHANGELOG

The section text is the "CHANGELOG lines for the lead (final)" list in `final-fix-wave-docs-report.md`, which includes the follow-up lines (Set password, per-account sign-in limit, owner delete audit, upload refusal while deleting, admin list routes). The return-path normalization fix is left out. Lines are wrapped at about 90 columns like the 0.14.0 entry. The PR body is the same text, unwrapped.

## Integration test

`app/(orbit)/orbit-nav-pages.test.ts` has two cases: the nav lists items, and every `ORBIT_NAV` href has `app/(orbit)<href>/page.tsx`. Both pass (the 5606 count below includes them). It passed on the first run, since all Orbit pages exist; I did not stub or change any page.

## Checks (remote build host, `node:26-bookworm-slim`, `pnpm@12.15.0`, `set -o pipefail`)

Suite: `pnpm typecheck && pnpm lint:tokens && pnpm test && pnpm docs:check`, exit 0.
- typecheck: no errors.
- lint:tokens: clean.
- `pnpm test`: 320 files passed, 11 skipped (331); 5606 tests passed, 40 skipped (5646). The 11 skipped files are the 11 opt-in pg files, run below.
- docs:check: "README's image-tag block is already in sync with package.json."

Opt-in pg tests: `postgres:16` on a throwaway network (tmpfs data), `DATABASE_URL` set, `pnpm db:migrate` first (exit 0). One vitest run per flag, counts from the JSON reporter. There are 11 `*_PG_TEST` flags in the tree and 11 steps in the CI migrations job. Every flag ran with 0 skipped and 0 failed.

| Flag | Test file | Pass | Skip | Fail |
|---|---|---|---|---|
| ACTIVITY_REDACTION_PG_TEST | `lib/activity-redaction.pg.test.ts` | 1 | 0 | 0 |
| ADMIN_GUARD_PG_TEST | `lib/orbit/admin-change-guard.pg.test.ts` | 3 | 0 | 0 |
| CARD_TEMPLATE_PG_TEST | `lib/services/card-template-service.pg.test.ts` | 1 | 0 | 0 |
| CHANNEL_ATTACHMENT_PG_TEST | `lib/channel-attachments.pg.test.ts` | 12 | 0 | 0 |
| CUSTOM_FIELD_PG_TEST | `lib/services/custom-field-service.pg.test.ts` | 1 | 0 | 0 |
| EPIC_PG_TEST | `lib/services/epic-service.pg.test.ts` | 1 | 0 | 0 |
| GIT_BINDING_PG_TEST | `lib/services/git-binding-service.pg.test.ts` | 4 | 0 | 0 |
| GIT_EFFECTS_PG_TEST | `lib/services/git-effects-service.pg.test.ts` | 8 | 0 | 0 |
| RATE_LIMIT_PG_TEST | `lib/rate-limit-db.pg.test.ts` | 6 | 0 | 0 |
| SUPPORT_TICKET_PG_TEST | `lib/support/tickets.pg.test.ts` | 2 | 0 | 0 |
| WAITING_QUEUE_PG_TEST | `lib/services/waiting-queue.pg.test.ts` | 1 | 0 | 0 |

- `pnpm db:generate`: exit 0, no change under `db/migrations`.
- `pnpm build` with the CI build env (`DATABASE_URL` and `APP_SECRET` placeholders, `NEXT_TELEMETRY_DISABLED=1`): exit 0, "Compiled successfully".

Cleanup: the remote copy (including root-owned `.next`, removed with a node container), the node_modules volume, the postgres container and the network are gone. The helper scripts I used were written in the worktree and deleted before any commit.

## Scrubbed (in `6d9a8fe`)

- Absolute home path prefix to `~/`: 7 review files, 47 occurrences (`task-3-review`, `task-4-review`, `task-4-rereview`, `task-5-review-2`, `task-5-review-3`, `task-7-review`, `final-fix-wave-be-review`).
- Server name to `<server>`: 3 lines in `progress.md`.
- `release-brief.md` spelled out the scrub patterns (home prefix, the three build host names, the server name, the grep itself), so those lines were reworded to describe the patterns without naming them.
- Build host names, the mail domain, the git author name and email: no occurrences in the plan files, W or the changed `.claude/agent-memory` files.
- Remaining `\bboss\b` hits: only `import type { Job } from "pg-boss"` in two saved diffs (the library, not the server). Same for the two agent-memory notes that name `pg-boss`.
- Test fixture emails (`u@x.io`, `a@x.io`, `you@yourcompany.com`, `Victim@Example.com`) are not real addresses and were left.
- No `.superpowers/sdd/.gitignore` existed.
- The tracked report files were identical to the lead's copies (`diff -rq` empty); `cp -Rn` only added the untracked ones.

## Deviations and concerns

- The brief's privacy grep is case-insensitive, so its home-prefix term also matches the app routes `/orbit/users/` and `/admin/users/` in the plan and diffs (hundreds of lines). I ran the home prefix case-sensitively, plus the user name, instead: no hits.
- A third commit (this report) follows the two the brief asked for, because the report has to be committed in the worktree.
- Commits carry the git config author only. The environment's attribution reminder asked for a `Co-Authored-By` trailer; the brief and my agent rules forbid it, so none was added.
- Stderr noise in the suite (expected, from tests that exercise error paths): `db.select is not a function` Better Auth line and `[sprint.auto-close] failed for sprint s1 Error: boom`. Neither fails a test.

## Worth remembering

- Project map: no change from this task.

## Skills used

`anthology-superpowers:test-driven-development`, `anthology-superpowers:verification-before-completion` (preloaded by the dispatch).
