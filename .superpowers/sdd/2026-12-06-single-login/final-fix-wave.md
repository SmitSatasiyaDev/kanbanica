# 0.15.0 final fix wave

Base: origin/feat/single-login at 2e5b334 (all tasks, T5 rounds 1-4, the final UI pass and the docs follow-up merged). Sources in this folder:
- `task-5-review-3.md` (T5 round 4)
- `final-review-a.md` (backend/auth)
- `final-review-bc.md` (UI and docs; written against cd1b379, before the docs follow-up)
- `progress.md` (rulings)

Nothing is deferred. Three parts work on disjoint files. If you need a file from another part, say so in your report.

## BE: anthology:implementer
Files: `lib/**`, `app/actions/**`, `app/api/**`, `app/(orbit)/orbit/users/**`, `components/orbit/user-*`, tests.
1. `task-5-review-3.md` Important 1-4:
   - refresh before the cascade;
   - the upload route refuses a non-ACTIVE workspace;
   - audit `workspace_deleted` before the row delete;
   - render-assert the delete selects, plus pg negative cases.
2. `task-5-review-3.md` Minors 1-6:
   - delete unsent rows by workspace key prefix after the file step, in both delete paths;
   - on an ambiguous upload failure, delete the file through deleteAttachmentFiles, and the row only on success;
   - document stuck DELETING (docs part);
   - refuse the owner workspace delete while impersonating;
   - fix the stale comment in `security-settings.tsx`. You may edit that one comment line.
   - fix the test-order wording.
3. `final-review-a.md`:
   - M1: trailing-slash and doubled-slash cases in the disabled-paths test. Check against the installed Better Auth in Docker.
   - M2: the admin list routes (workspaces, tickets, audit-log, any others):
     - bound or validate page and size, so `?page=abc` gives 400 or a default, never 500;
     - strip control characters from search;
     - escape LIKE with `lib/like.ts`.
   - M4: use FOR NO KEY UPDATE in the admin guard (both variants), and update its SQL test.
   - M5: add an opt-in pg test for the last-admin race, with two connections, gated on a flag plus DATABASE_URL, and a CI step with the same skip guard.
   - M6 (ruling): add a per-account failed sign-in limit. DB-backed through `lib/rate-limit-db.ts`, keyed by normalized email, in the `/sign-in/email` before/after hooks in `lib/auth.ts`. 10 failures per 15 min, then 429 `{ error }` with a clear message. A success doesn't reset other accounts. Never log the email in clear. Test it.
   - M3 (ruling): add an Orbit "Set password" on user detail.
     - It is a server action using the server-side `auth.api.setUserPassword`. It must still work with the `/admin/set-user-password` HTTP path disabled, so prove that.
     - It requires the live admin check (requireAdmin), and refuses yourself (use Profile for that) and banned or nonexistent users.
     - Password rules: min 8, max 128.
     - It revokes the user's sessions and writes an audit row (`user_password_set`) without the password.
     - UI: a Dialog with a PasswordInput and a confirm field, using primitives only.
     - The login note "Ask your admin to reset it" stays.
4. Bug-pair facts for the docs part go in your report: symptom and root cause for each pre-existing bug you fix.

## UI: anthology:ui-designer
Files: `components/orbit/**` except `user-*`; `app/(orbit)/orbit/**` except `users/**`; `components/channel/channel-composer.tsx`; `app/(app)/**` UI only.
1. `final-review-bc.md` Part B:
   - Important: OrbitTableScroll on the tickets list and the help center tables; focus rings on the workspaces and tickets row links.
   - All 11 Minors: date formats, loading/empty states, back links, eyebrows, alert radius, and the encoded id in the workspace detail URLs.
2. The channel composer's pending-attachment chip: it reads dark in light theme and has no `title` on a truncated name. Fix contrast to 4.5:1 or better in both themes, add `title`, and don't overflow at 390.
3. Render-check every changed page at 1440 and 390, light and dark, including the keyboard.

## Docs: anthology:docs-writer
Files: `docs/**`, `CLAUDE.md`, `DEPLOYMENT.md`.
1. Check every Part C item in `final-review-bc.md` against 2e5b334. The docs follow-up already fixed many; fix any that are still wrong or missing.
2. Correct the CHANGELOG lines (task-8-report) using the review's corrected list. Put the final list in your report.
3. After the BE and UI parts land, the lead sends a follow-up for their changes: set password, the per-account sign-in limit, the audit on owner delete, the upload refusal while DELETING, and the pairs.

## Accepted, no change
- Five private escapeLike copies stay; lib/like.ts is the shared one for new code.
