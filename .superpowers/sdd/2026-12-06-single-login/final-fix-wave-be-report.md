# 0.15.0 final fix wave: BE report

Status: DONE. Branch `wt-15-fw-be`, based on origin/feat/single-login 2e5b334, then merged with origin/feat/single-login (UI and docs parts). Not pushed.

## Commits

1. `6981baf` fix(workspace): close the owner and force delete gaps from the task 5 review
2. `3b68ba0` fix(orbit): lock live admins FOR NO KEY UPDATE and test the last-admin race on Postgres
3. `d787517` fix(admin): validate page and search on the admin list routes
4. `440f173` feat(auth): limit failed password sign-ins per account
5. merge of origin/feat/single-login (UI and docs reports, Orbit shell files)
6. `a3850b3` feat(orbit): set a user's password from Orbit, and align the users pages
7. the report, memory notes and a test-mock follow-up are in the last commit (see `git log`)

## What changed, by finding

### task-5-review-3.md

| Finding | Fix |
|---|---|
| Important 1: refresh after the cascade reaches no one | `deleteWorkspace` calls `refreshWorkspace` right after the `DELETING` update (members still exist) and again after the row delete. Test records the writes at each call: `[["update"], ["update","delete"]]`. |
| Important 2: upload route ignores DELETING | `app/api/channel-attachments/route.ts` answers 404 `{ error: "Workspace not found" }` unless the workspace is ACTIVE (after the 403 membership check). |
| Important 3: no audit on owner delete | `audit({ action: "workspace_deleted", actorId, actorEmail, entityType: "workspace", entityId, description: 'Owner deleted workspace "<name>"' })` after the files and before the row delete. Not written on a name mismatch or a failed file step. |
| Important 4: delete selects not proven scoped | `test/authz-mock.ts` now records each select's `where` in `dbState.selectLog[n].where` (additive). `channel-attachment-lifecycle.test.ts` renders the `where` of the `deleteChannelMessage` select (`message_id = $1`) and the `deleteChannel` select (`channel.id = $1 and channel.workspace_id = $2`). Mutation checked: dropping either clause fails the test. Pg negatives added (see below). |
| Minor 1: unsent rows outlive the workspace | New `deleteUnsentChannelUploads(workspaceId)` in `lib/workspace-storage.ts` (unsent rows only, `file_url LIKE 'channels/<ws>/%'` with `escapeLike`, never throws). Called after the file step in both the owner action and the force-delete route. |
| Minor 2: ambiguous upload failure | On an upload failure the route calls `deleteAttachmentFiles` for that row and deletes the row only when it reports the file gone (a missing file counts as deleted). Otherwise the row stays for the daily sweep. |
| Minor 3: stuck DELETING | Docs part. |
| Minor 4: impersonation guard | `deleteWorkspace` refuses with "You can't delete a workspace while impersonating its owner." before any read or write. |
| Minor 5: stale comment | `components/workspace/security-settings.tsx` comment now says "deleted". |
| Minor 6: test-order wording | The `deleteWorkspace` test now captures the writes at the time the files step runs (`["update"]`), so its title (shuts, then files, then rows) is actually proven. |

Pg negatives (`lib/channel-attachments.pg.test.ts`, 12 tests, all pass on postgres:16 after `db:migrate`): deleting a message touches no other message's file and no unsent upload; deleting a channel touches no file of another channel and does nothing when asked through the wrong workspace; upload refused (404) for a DELETING workspace; `deleteUnsentChannelUploads` removes only the workspace's unsent rows.

### final-review-a.md

- **M1** (disabled paths): tests added for 9 odd spellings of all 21 disabled paths (trailing slash, two trailing slashes, doubled slash before and inside, dot segment, parent segment, upper case, encoded slash, encoded letter). Checked against the installed Better Auth 1.7.29 in Docker: all answer 404, so no code change was needed. Why it is safe: the router (skipTrailingSlashes off) does not map those spellings to the endpoint at all (probed with the kept `/admin/has-permission` and `/admin/stop-impersonating`: only the exact path and the dot-segment spelling, which the URL parser folds into the exact path, reach a handler), and `normalizePathname` strips trailing slashes for the `disabledPaths` comparison anyway. The test keeps it that way across upgrades.
- **M2** (admin list routes): new `lib/admin-list-params.ts` (`parseAdminListParams`). Page must be 1 to 7 digits and at most 1,000,000, otherwise it falls back to 1 (never 400, never 500). Search has control characters removed (NUL included), is trimmed and capped at 100. Page size stays fixed at 50 (no size parameter exists). Workspaces, tickets and audit-log all use it, and workspaces and tickets now match with `likeContains`. These were the only three admin routes with page or search. `withoutControlCharacters` is now exported from `lib/orbit/user-list-params.ts`.
- **M4** (FOR NO KEY UPDATE): **landed.** `lockLiveAdmins` in `lib/orbit/admin-change-guard.ts` uses `.for("no key update")`; both `assertAdminChangeAllowed` and `assertNotLastAdminAccount` share it. The unit test was updated. On a real Postgres, with `FOR UPDATE` the sign-in test fails ("blocked"), with `FOR NO KEY UPDATE` it passes.
- **M5** (race test): `lib/orbit/admin-change-guard.pg.test.ts`, gated on `ADMIN_GUARD_PG_TEST=1` plus an explicit `DATABASE_URL`, and it refuses to run on a database that holds another live admin. Two connections, the first held open: A demotes B while B demotes A, the second waits, then is refused with "Your admin access ended", exactly one admin is left. Also: the last admin cannot be demoted, and a session insert (sign-in) is not blocked while the guard lock is held. Mutations checked (no lock fails the race test, `FOR UPDATE` fails the sign-in test). CI step added to `.github/workflows/ci.yml` with the skipped, failed or pending check.
- **M6** (per-account sign-in limit): `lib/sign-in-limit.ts` plus `before` and `after` hooks in `lib/auth.ts`. Key `sign-in-fail:<sha256 of the trimmed, lower-cased email>`, stored through `rate-limit-db` (`peekRateLimit` before, `consumeRateLimits` after). 10 failures in a 15-minute fixed window, then 429 with `{ code: "TOO_MANY_SIGN_IN_ATTEMPTS", message: "Too many failed sign-in attempts for this account. Try again in N minutes." }` and a `Retry-After` header. Only a 401 from `/sign-in/email` counts (unknown email, no password, wrong password); a correct password refused for another reason (unverified, banned) and malformed requests do not. A refused attempt costs nothing. Unknown emails count the same, so a refusal reveals nothing. A success resets nothing and never touches another account. Fails open when the counter store errors. The email is never in a key, a log line or the table. The login form already shows the server's message for an unknown 429 code (`authClientErrorMessage`, test added). Tested through the real Better Auth instance on the memory adapter (`lib/auth-sign-in-limit.test.ts`, 11 tests) plus unit tests. Three older auth tests (`auth-signup-gate`, `auth-session-revocation`, `auth-code`) now mock `@/lib/rate-limit-db` to avoid noise from the fail-open path.
- **M3** (Set password): `setUserPasswordAction` in `app/actions/orbit-users.ts`. `requireAdmin()` first; refuses yourself (points to Profile), a missing user and a banned user; password 8 to 128 characters and a matching confirmation (server side too); calls `auth.api.setUserPassword` with the admin's request headers (the plugin re-checks the session and role, and creates the credential account when the user has none); then deletes the user's sessions (`user_id` or `impersonated_by`, as ban does); then writes the audit row `user_password_set` (description "Set a new password for <email>", no password anywhere); `revalidatePath("/orbit/users", "layout")`. `lib/auth-set-user-password.test.ts` proves, on the real instance, that the HTTP route answers 404 with an admin cookie while the server-side call works, that the new password signs in and the old one does not, that an account with no password gets one, and that a non-admin and a caller with no session are refused. UI: `UserPasswordButton` in `components/orbit/user-actions.tsx` (Dialog, two `PasswordInput` fields, inline error, Spinner, fields cleared on close). The detail page shows it for another user who is not banned. "Ask your admin to reset it" is untouched.

### Users-page items from the lead

1. B-M10: the detail header passes no description when the title is the email.
2. Eyebrows on `users/page.tsx`, `users/[id]/page.tsx` and `users/[id]/not-found.tsx` are "People".
3. Both pages use `ORBIT_LINK_FOCUS`; the private `LINK_FOCUS` copies are gone.
4. The back link is `OrbitBackLink`.
5. The ban reason alert has `overflow-hidden`.
6. Own-account note on the detail page now also mentions password changes and points to Profile.

Render check (throwaway stack, BrowserOS Neo, 127.0.0.1): users list at 1440 dark, 390 light; detail (named user) at 1440 dark and 390 dark; detail of an email-only user at 390 light (title wraps in two lines, email shown once, scrollWidth 390); banned user at 1440 light (no Set password, alert corners clipped); Set password dialog at 1440 dark and 390 dark (mismatch error alert visible). End to end: the real submit showed the toast "Password set for ann@example.com / They are signed out everywhere.", the new password signed in (200), the old one 401, and `audit_logs` held `user_password_set`. Keyboard: the back link and the list row link both show `:focus-visible` with the ring. Not rendered: light theme of the dialog, the users list at 1440 light, the not-found page (covered by source tests). The throwaway stack, network, volume and tab are removed; `next.config.mjs` was edited for the run and reverted (clean `git status`).

## Verification

All in Docker (`node:26-bookworm-slim`, own `node_modules` volume, removed afterwards).
- `pnpm vitest run app lib components test`: 318 files passed, 10 skipped (the opt-in pg files); 5577 tests passed, 34 skipped, 0 failed.
- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- Opt-in pg tests on postgres:16 after `pnpm db:migrate`: `lib/channel-attachments.pg.test.ts` 12 passed, `lib/orbit/admin-change-guard.pg.test.ts` 3 passed.
- RED runs seen before the code for: workspace delete, upload route, force delete route, `workspace-storage`, admin list routes, sign-in limit, users pages. Two items were written test-and-code in one step and verified by mutation instead: FOR NO KEY UPDATE (pg test fails with `FOR UPDATE`) and the M1 spellings (the behavior already held, so that test cannot go red; it pins it).
- `biome format --write` run on the files I created or rewrote, not on pre-existing files (the repo has baseline format differences there).

## Bug-pair facts for the docs part

Only one fix is for a bug that exists on main. The others were introduced and fixed inside this branch, so they need no pair.

- **Pair: admin list routes fail on bad input** (pre-existing). Symptom: `GET /api/admin/workspaces`, `/tickets` and `/audit-log` answered 500 for `?page=abc` and for a search containing a NUL byte (`?search=%00`); on workspaces and tickets the search text acted as a LIKE pattern, so `%` and `_` matched anything. Root cause: `Number.parseInt("abc")` is NaN, so the offset became NaN and Postgres rejected it; the search string went to Postgres unfiltered, which refuses a NUL in text; two of the routes built `%${search}%` without escaping. Fix: `lib/admin-list-params.ts` (bad page falls back to 1, control characters removed, search capped at 100) and `likeContains` on all three.
- Branch-only (no pair, but worth a sentence in the release notes): the last-admin lock used `FOR UPDATE`, which made an admin's sign-in wait for a whole account purge; it is now `FOR NO KEY UPDATE`. A channel upload to a DELETING workspace is refused (404). A failed upload now deletes its file before its row.

## For the docs part (what changed in behavior)

- New audit actions: `workspace_deleted` (owner delete) and `orbit.user_password_set`.
- M4 landed (FOR NO KEY UPDATE).
- New CI step: "Run the last-admin guard test against the migrated database" (`ADMIN_GUARD_PG_TEST=1`).
- Sign-in limit (superseded by "Fix round 1" below: two buckets, 10 per account and address plus 100 per account, so one attacker cannot lock the owner out): 429 code `TOO_MANY_SIGN_IN_ATTEMPTS`, DB-backed, so it survives restarts and covers every instance. The per-IP limit (10 a minute, in memory) stays.
- Orbit user detail has "Set password" (not for yourself, not for a banned user); the user is signed out everywhere; the HTTP route `/api/auth/admin/set-user-password` still answers 404.
- The owner workspace delete refuses while impersonating, and the upload route refuses a DELETING workspace.
- Stuck DELETING (task-5 Minor 3): unchanged, still for the docs.

## Project-map line for the lead

Add to `reference-project-map.md`: `lib/sign-in-limit.ts` (per-account failed password sign-in counter, used by the hooks in `lib/auth.ts`, DB-backed through `lib/rate-limit-db.ts`), `lib/admin-list-params.ts` (page and search parser for the `app/api/admin` list routes), and `deleteUnsentChannelUploads` next to `deleteWorkspaceFiles` in `lib/workspace-storage.ts`. Tests: `test/authz-mock.ts` records each select's `where` in `dbState.selectLog`.

## Open questions

None. The audit action is `orbit.user_password_set`, matching the other Orbit user actions (lead's follow-up). Earlier mentions of `user_password_set` in this report mean this action.

Skills used: anthology-superpowers:test-driven-development, anthology-superpowers:verification-before-completion. No background commands remain.

## Fix round 1 (security review `final-fix-wave-be-review.md`)

### I1: a burst of parallel wrong passwords got past the limit
The old hook counted a failure after the password check, so 30 parallel guesses all passed a count that nobody had added to yet. Now `reserveSignInAttempt` (`lib/sign-in-limit.ts`) takes a slot in one atomic upsert BEFORE the password is checked (`consumeRateLimits`, both buckets in one statement). The after hook keeps the slot only for a 401; a success, a 403 (correct password, unverified email), a malformed request and a refused attempt all give it back through the new `refundRateLimit` (`lib/rate-limit-db.ts`, `GREATEST(count - 1, 0)`, in the window the slot was taken in). A refused attempt therefore costs nothing and does not extend the lock. If the counter store is down the sign-in fails open (the slot is `null`, nothing to give back), as before.
Tests: `lib/auth-sign-in-limit.test.ts` (real Better Auth on the memory adapter): 30 parallel wrong passwords from one address give exactly 10 x 401 and 20 locked; 130 parallel from many addresses give exactly 100 x 401. Real SQL on postgres:16: `lib/rate-limit-db.pg.test.ts` (new, flag `RATE_LIMIT_PG_TEST=1`, own CI step "Run the rate-limit counter test against the migrated database"): 30 parallel callers get exactly 10 slots, 30 parallel `reserveSignInAttempt` give 10 slots and leave both counters at 10, a refund floors at 0 and touches only its key and window.

### I3: one attacker could lock the owner out (lead ruling: two keys)
Both keys are hashed; no email or IP is stored in clear.
- Account plus client address: `sign-in-fail-ip:<sha256(lower(trim(email)) + "\n" + ip)>`, limit 10 per 15 minutes. The address is read with `clientIpHeaderName()` (the same trusted-header setting the rest of the app uses).
- Account across all addresses: `sign-in-fail:<sha256(lower(trim(email)))>`, limit 100 per 15 minutes.
An attempt is refused (429 `TOO_MANY_SIGN_IN_ATTEMPTS`, `Retry-After` set to the longer wait) when either is full. Tests: one address locked while another address still signs in to the same account; the account-wide cap of 100 holds across 100 addresses and then locks everyone; other accounts are unaffected; keys hold no `@`, address or IP.

For the docs (recovery SQL for an admin; the email is lower-case and trimmed):
```sql
-- Clear the whole account (every address):
DELETE FROM rate_limit_counter
 WHERE key = 'sign-in-fail:' || encode(sha256(convert_to(lower(trim('<email>')), 'UTF8')), 'hex');
-- Clear one address only:
DELETE FROM rate_limit_counter
 WHERE key = 'sign-in-fail-ip:' || encode(sha256(convert_to(lower(trim('<email>')) || E'\n' || '<ip>', 'UTF8')), 'hex');
```
The counters also clear on their own when the 15-minute window ends.

### Found while verifying I1: a deadlock in the counter SQL
Running the pg tests with all three pg files at once produced `deadlock detected` on the upsert. Cause: a multi-row upsert locks its rows in VALUES order and the first refund was one UPDATE over two rows, which locks in scan order, so a refund and an upsert could each hold one counter and wait for the other. A failed reserve fails open, so the symptom would have been a guess that skipped the limit. Fix in `lib/rate-limit-db.ts`: `consumeRateLimits` sorts its rows by key, and `refundRateLimit` runs one UPDATE per counter in key order (each holds one lock and ends). New tests: key order in both functions (unit), and a pg stress test of 120 parallel reserve and release calls from 12 addresses sharing one account counter, which asserts no reserve failed open. Five repeated runs pass. Branch-only, so no bug pair.

### I2: Set password on an admin account (lead ruling)
`setUserPasswordAction` refuses an admin target: "Admins can't have their password set from Orbit. Demote them first, or ask them to use Profile." The target select now reads `role`, and the check runs after the banned check and before `auth.api.setUserPassword`. `users/[id]/page.tsx` hides the Set password button for an admin target (and for a banned one, as before). Tests in `orbit-users.test.ts` (admin target refused, nothing written, no audit, no session delete) and `page.test.ts` (button hidden for an admin).
For the docs: a forgotten admin password needs demote, then set the password (each step is audited), or the CLI.

### M1: audit before the session delete
The audit row `orbit.user_password_set` is written right after `auth.api.setUserPassword` succeeds. Ending the sessions is in try/catch: on failure it logs, calls `refreshUsers()` and returns "Password set, but their sessions could not be ended. Run it again." Running it again sets the same password and retries the delete. The order test and the failure and retry tests are in `orbit-users.test.ts`.

### M2: first refresh awaited
`deleteWorkspace` now awaits the first `refreshWorkspace` (members are told before the files go). Test: a slow first refresh finishes before the file delete starts (`workspace-delete.test.ts`).

### M3: upload racing a delete
`app/api/channel-attachments/route.ts`: after a successful upload the route re-reads the workspace status. If it is no longer ACTIVE it deletes the file through `deleteAttachmentFiles`, deletes the row, and returns 404 `{ error: "Workspace not found" }`. If the file delete fails the row is kept and logged (the storage-first rule), so a later sweep can retry.
Force delete (`app/api/admin/workspaces/[id]/route.ts`): the route now sets the workspace to DELETING before `deleteWorkspaceFiles`, so no new upload starts once cleanup begins. Choice for a partial failure: if the file delete fails (502) the workspace STAYS in DELETING. It is hidden from everyone, and a retry of the same route works because the route finds the workspace by id alone, so the admin runs force delete again. A 400 (bad id) or 404 leaves the status untouched. Tests cover DELETING before files, stays DELETING then the retry succeeds, and untouched on 400 and 404.

### M4: dialog
`UserPasswordButton` (`components/orbit/user-actions.tsx`): `try { ... } catch { setError("Couldn't set the password. Try again.") } finally { setSaving(false) }`, so a thrown action no longer leaves the button stuck on Saving. Source-level test in `components/orbit/user-actions.test.ts`.

### M5
The rename test edit was already committed in 14c37a0; this round's tests all use `orbit.user_password_set`.

### Verification (Docker, `node:26-bookworm-slim`)
- `pnpm vitest run app lib components test`: 319 files passed, 11 skipped (opt-in pg files); 5604 tests passed, 40 skipped, 0 failed.
- `pnpm typecheck` clean; `pnpm lint:tokens` clean.
- Opt-in pg tests on postgres:16 after `pnpm db:migrate`, all three files together, 5 repeated runs: `rate-limit-db.pg` 6, `channel-attachments.pg` 12, `admin-change-guard.pg` 3 (21), plus the unit file; all passed. The channel and admin-guard files are gated by `CHANNEL_ATTACHMENT_PG_TEST=1` and `ADMIN_GUARD_PG_TEST=1`.
- No separate RED run for the I1/I3 tests (written together with the code). The deadlock was seen red on the first multi-file pg run before its fix.

### Bug-pair facts
Everything in this round was introduced and fixed inside this branch, so no new pairs. The only pre-existing bug pair is still the admin list routes above.

### Project-map line (replaces the `lib/sign-in-limit.ts` text above)
`lib/sign-in-limit.ts` (two per-account buckets for failed password sign-ins: reserve a slot before the check, release it unless the result is a 401; used by the hooks in `lib/auth.ts`, DB-backed through `lib/rate-limit-db.ts` with `consumeRateLimits` and `refundRateLimit`, both in key order).
