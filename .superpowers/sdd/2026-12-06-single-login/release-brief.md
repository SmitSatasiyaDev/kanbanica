# 0.15.0 release (plan Task 9): lead's instructions

W is `.superpowers/sdd/2026-12-06-single-login/` in the main checkout. Plan Task 9 is in `.superpowers/plans/2026-12-06-single-login.md`. These instructions win where they differ from the plan.

1. **Branch.** Run `git fetch origin && git checkout -b wt-15-release origin/feat/single-login` at the HEAD the dispatch names. Then `git merge origin/main` (main = v0.14.0 plus records), and confirm it applies with no code conflict.
2. **Integration test (plan Step 1).** Add `app/(orbit)/orbit-nav-pages.test.ts`.
3. **Confirm (replaces plan Step 2):**
   - `package.json` reads 0.14.0.
   - The newest migration is `0048_channel_attachment_pending.sql`. It is the only new migration, by the lead's ruling, and it contains only `SET LOCAL lock_timeout` plus `DROP NOT NULL`.
   - `app/admin` does not exist.
   - A second `pnpm db:generate` reports no changes.
4. **Version and CHANGELOG.**
   - Set `"version": "0.15.0"`.
   - Insert `## [0.15.0] - <UTC date when you commit>` under `## [Unreleased]`.
   - The text is "## CHANGELOG lines for the lead" in W/final-fix-wave-docs-report.md. That is the corrected final list, and it wins over the plan's Step 3 list and over task-8-report.md.
   - If the docs report's follow-up added lines for the final fix wave (set password, the per-account sign-in limit, the audit on owner delete, the upload refusal while deleting), include them.
   - Keep the return-path normalization fix out; it was caught before release.
   - Read the 0.14.0 entry for house style.
5. **README.** Run `pnpm docs:sync`, then `pnpm docs:check`.
6. **.superpowers records.**
   - Copy the main checkout's untracked 0.15 records into the branch: `.superpowers/plans/2026-12-06-single-login.md`, `.superpowers/plans/2026-12-06-single-login-design.md`, and all of W, every file.
   - Delete any `.superpowers/sdd/.gitignore`.
   - Scrub:
     - absolute home path prefixes become `~/`;
     - the three private build host names become `<build-host>`;
     - the production server name becomes `<server>`. Match it as a whole word, not the `pg-boss` library or code identifiers;
     - any git author email becomes `<author-email>`.
   - Then the privacy grep (home path prefix, the three host names, the mail domain) must print nothing. Check the remaining server-name hits by eye.
   - Run the same scrub over any `.claude/agent-memory` file the branch changed.
   - Commit separately as `chore(superpowers): 0.15.0 plan ledger and review records`.
7. **Checks.**
   - Run on the remote host. Read /tmp/kbn-mcp/remote-note.txt first. Run the helper from the worktree root, and run `--clean` afterwards.
   - The suite: `pnpm typecheck && pnpm lint:tokens && pnpm test && pnpm docs:check`.
   - Every opt-in pg test: each `*_PG_TEST` flag in the tree, with DATABASE_URL, on a throwaway postgres:16 after `pnpm db:migrate`.
   - `pnpm db:generate`, which must report no changes.
   - `pnpm build` with the CI build env.
   - Use `set -o pipefail` when you pipe.
8. **Commits and PR.**
   - Make two commits: `Kanbanica 0.15.0` (version, CHANGELOG, README, the nav-pages test) and the superpowers commit.
   - Use the git config author only. No Co-Authored-By, no "Generated with", no mention of AI.
   - Push `wt-15-release`. Open a PR to `main` titled `Kanbanica 0.15.0`, with the CHANGELOG section as the body and no attribution footer.
   - Do not merge.
9. **Report.** Write W/release-report.md: the commits, check results (counts, plus pass/skip counts for each pg flag), the PR URL, and anything you scrubbed.
