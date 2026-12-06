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

- New audit actions: `workspace_deleted` (owner delete) and `user_password_set`.
- M4 landed (FOR NO KEY UPDATE).
- New CI step: "Run the last-admin guard test against the migrated database" (`ADMIN_GUARD_PG_TEST=1`).
- Sign-in limit: 10 failures per account per 15 minutes, 429 code `TOO_MANY_SIGN_IN_ATTEMPTS`, DB-backed, so it survives restarts and covers every instance. Anyone can lock a known address out for the rest of the window (accepted cost). The per-IP limit (10 a minute, in memory) stays.
- Orbit user detail has "Set password" (not for yourself, not for a banned user); the user is signed out everywhere; the HTTP route `/api/auth/admin/set-user-password` still answers 404.
- The owner workspace delete refuses while impersonating, and the upload route refuses a DELETING workspace.
- Stuck DELETING (task-5 Minor 3): unchanged, still for the docs.

## Project-map line for the lead

Add to `reference-project-map.md`: `lib/sign-in-limit.ts` (per-account failed password sign-in counter, used by the hooks in `lib/auth.ts`, DB-backed through `lib/rate-limit-db.ts`), `lib/admin-list-params.ts` (page and search parser for the `app/api/admin` list routes), and `deleteUnsentChannelUploads` next to `deleteWorkspaceFiles` in `lib/workspace-storage.ts`. Tests: `test/authz-mock.ts` records each select's `where` in `dbState.selectLog`.

## Open questions

None. Audit action names follow the ruling literally (`user_password_set`, no `orbit.` prefix, unlike the other Orbit user actions); say if you want `orbit.user_password_set` for consistency.

Skills used: anthology-superpowers:test-driven-development, anthology-superpowers:verification-before-completion. No background commands remain.
