# Task 4 report: Users list, user detail, legacy user routes removed

Branch `wt-15-task4`, based on `origin/main` (91ee9e0), then merged with `origin/feat/single-login` (6c25612, Task 2).

## Commits

- `7935e6b` feat(orbit): user search and detail with sessions and impersonation
- `48c70ce` Merge of `origin/feat/single-login` (one conflict, `app/(orbit)/orbit/users/page.tsx`, resolved by taking my page with Task 2's import paths)
- A final commit with the swap follow-ups and this report (see `git log`).

## SWAP(task-2) stand-ins: all swapped, none remain

| Stand-in | Replaced by |
|---|---|
| `components/orbit/swap-task2.tsx` (re-export of the header and a minimal `OrbitPagination`) | deleted |
| `OrbitPageHeader` import in `users/page.tsx` and `users/[id]/page.tsx` | `@/components/orbit/orbit-page-header` |
| `OrbitPagination` import in `users/page.tsx` | `@/components/orbit/orbit-pagination` (real one has no `"use client"`, so passing `hrefFor` from a server page works) |

`orbitFetcher` and `OrbitLoadError` were never needed: both pages read on the server.
`grep -rn "SWAP(task\|swap-task2" app components lib` is empty.

## Files

Created:
- `lib/orbit/user-list-params.ts` (+ test): `OrbitUserStatus`, `ORBIT_USERS_PAGE_SIZE = 50`, `parseOrbitUserListParams`, plus `escapeLikePattern` and `orbitUsersHref` (pure helpers).
- `lib/orbit/users.ts` (+ test): `listOrbitUsers`, `getOrbitUserDetail`, `OrbitUserRow`, `OrbitSessionRow`, `OrbitUserWorkspaceRow`.
- `lib/orbit/impersonation-url.ts` (+ test): `impersonationLandingUrl(body)`, follows only a same-origin path from the impersonate route, else `/`.
- `app/(orbit)/orbit/users/[id]/page.tsx` (+ `page.test.ts`).
- `components/orbit/user-impersonate-button.tsx`, `components/orbit/orbit-date-time.tsx` (client component, see Deviations).

Modified: `app/(orbit)/orbit/users/page.tsx`, `components/orbit/user-actions.tsx` (`afterDeleteHref`, clearer delete dialog copy), `app/actions/orbit-users.ts` (`revalidatePath("/orbit/users", "layout")` x3), `app/actions/orbit-users.test.ts` (asserts the call for ban, role and delete).

Deleted: `app/api/admin/users/route.ts`, `[id]/route.ts`, `[id]/ban/route.ts`, `[id]/unban/route.ts`. `impersonate/` stays.

## Interfaces exported (as published)

- `type OrbitUserStatus = "all" | "active" | "banned"`, `parseOrbitUserListParams(sp)`, `ORBIT_USERS_PAGE_SIZE = 50` (in `lib/orbit/user-list-params.ts`).
- `listOrbitUsers(p)`, `getOrbitUserDetail(id)` (in `lib/orbit/users.ts`).
- `UserImpersonateButton({ userId })`; `UserDeleteButton` gains `afterDeleteHref?: string`.

## Tests (all in Docker, own volume `kanbanica-15t4-nm`, removed afterwards)

- Red first: the new tests failed before the code existed (5 files failed, 3 revalidate tests failed).
- After the merge and swap: `pnpm exec vitest run lib/orbit "app/(orbit)" app/actions/orbit-users.test.ts app/legacy-admin-removed.test.ts "app/api/admin"` gave 9 files, 42 tests passed. A wider run that also included `components/orbit` and `app/admin-console-links.test.ts` gave 12 files, 57 tests passed.
- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- I did not run the full `pnpm test` suite (the dispatch says CI runs it on the PR). `route-guards.test.ts` (Task 1) is not in this tree yet, so the deletions are not checked against it.
- `biome check` on the new files: only repo-wide advisory rules left (`noJsxPropsBind`, `useDestructuring`, `&&` in JSX). I restored the repo's inline `type` import style after `--write`.

## Manual check (BrowserOS Neo, throwaway stack, 66 seeded users, host `t4.127.0.0.1.nip.io:3960`)

Done: search by part of an email (`person0` gives 9), `100%` finds the one `100% Real_Name` user and `_` only that one (wildcards escaped), Banned tab, Active tab with a query, page 2 shows 16 of 66, `page=99` redirects to page 2, `page=-3&status=x` falls back to page 1 of all, empty result shows "No users found" with "Clear filters". Detail: sessions (expired one hidden, impersonated one shows `root@example.com`) and workspaces (long name wraps). Ban refreshes the detail in place: ban reason "Disabled by Orbit admin" shows and sessions drop to 0; unban restores. Impersonate Maya: banner shows in her workspace; "Exit impersonation" returns to Maya's Orbit page as the admin. Impersonate is hidden for an admin target and for yourself (the self page shows a note). Delete from the detail page lands on `/orbit/users` with the count down by one. Unknown id renders the 404. Light and dark at 1440 and 390: no horizontal page overflow (tables scroll inside their card), keyboard focus ring on the email link.

Not rendered: 1024 and 768 widths; the load-error states (the pages have none, they read on the server); a signed-out visit (Task 1's proxy owns that).

## Deviations and additions

1. `OrbitDateTime` (new client component): server components cannot know the viewer's time zone, and the old list formatted in the server's zone. It renders UTC on the server and the viewer's zone after mount (`useSyncExternalStore`), with the UTC instant in the tooltip.
2. Own row on the list and the whole detail page hide the role, ban and delete controls, since the actions refuse them silently; a note says "This is you" / "This is your own account...". The impersonate button is hidden for admin targets and for yourself.
3. The user detail shows the four facts ("Status", "Role", "Email verified", "Joined") as one card with a definition list rather than four stat cards.
4. `getOrbitUserDetail` selects explicit session columns: the legacy route returned `session.token` (a live credential) to the browser. "Impersonated by" shows the admin's email when that account exists, else the raw id.
5. `listOrbitUsers` escapes `%`, `_` and `\` in the search and orders by `createdAt desc, id desc` so paging is stable. The list page shows "1 user" (singular) in the description.
6. Delete dialog copy now names what happens to comments and activity (carried over from the legacy dialog) and is sentence case.
7. `impersonationLandingUrl` is local to Task 4. Task 1's `parseSafePath` could replace it once merged (optional).

## For the docs task (Task 8)

- `docs/authentication.md` lines 192 and 266 (and the two `docs/bugs/2026-12-0*orbit-ban-does-not-revoke-sessions.md` files) mention `app/api/admin/users/[id]/ban/route.ts` and "the legacy admin user page". The ban route is gone: Orbit's `toggleUserBanAction` (revokes sessions in one transaction) is the only ban path. Impersonation now starts from `/orbit/users/[id]`. Leave the bug files as history.
- `CLAUDE.md` "Legacy admin impersonation" paragraph: impersonate route stays, the button lives on the Orbit user detail page.
- No `/api/admin/users` GET, DELETE, ban or unban routes exist any more (only `impersonate`).

## Worth remembering (project map)

- `lib/orbit/` - server reads for Orbit pages (`users.ts`: `listOrbitUsers`, `getOrbitUserDetail`; `user-list-params.ts`: URL params for `/orbit/users`); `components/orbit/orbit-date-time.tsx` shows UTC timestamps in the viewer's zone.
- Memory note saved (git-ignored here): `reference-private-host-nip-io-cookie-jar`.

---

## Fix round 1

Started with `git merge origin/feat/single-login` (Tasks 1, 5, 6 and `lib/like.ts` came in, no conflicts). All seven review items are fixed; none are deferred.

### Results

Docker, own volume: `pnpm exec vitest run lib/orbit lib/user-deletion.test.ts lib/like app/actions app/api/admin "app/(orbit)" app/post-auth` gave 65 files, 691 tests passed (includes `app/api/admin/route-guards.test.ts`, which now checks the impersonate route and the deleted routes). `pnpm typecheck` and `pnpm lint:tokens` are clean. The new tests were run red first (the guard, actions and route tests failed before the code). I did not re-render the UI in the browser; the only UI change is that the role and ban forms now toast a refusal.

### I1: guard tests (`app/actions/orbit-users.test.ts`, rewritten)

Self-demote is a no-op and self-ban and self-delete are refused (no transaction, no update, no audit, no revalidate). The sole-owner case returns the 409-style error with no `purgeUser` and no audit. A successful delete calls `purgeUser("target1", <image key or null>, { beforeDelete })`. With `requireAdmin` rejecting, each of the three actions leaves update, delete, transaction, purge, audit and revalidate untouched. The three actions now return `{ error?: string }` instead of `void`, and the role and ban forms in `components/orbit/user-actions.tsx` show it as a toast (a refusal used to be a silent button).

### I2: last-admin rule under a row lock

- New `lib/orbit/admin-change-guard.ts`: `assertAdminChangeAllowed(tx, { actorId, targetId, change })` selects the live admin rows (`role = admin AND banned = false`) `FOR UPDATE` ordered by id (so two callers cannot deadlock), then refuses with `AdminChangeError` when the target does not exist ("User not found."), when the acting admin is no longer a live admin ("Your admin access ended..."; this is what stops admins A and B demoting each other at once, because the second waits for the lock and then sees its own row gone), and when a demote, ban or delete would remove the only live admin. Promote and unban skip the last-admin rule.
- `setUserRoleAction` and `toggleUserBanAction` call it first in their transaction. `deleteUserAction` calls it twice: once early with `db`, before the avatar file is deleted (so a refusal does not cost a user who stays their picture), and once under the lock through `purgeUser(..., { beforeDelete })`, which is a new optional third parameter run first inside the transaction. A refusal writes no audit row and does not revalidate.
- Tests: `lib/orbit/admin-change-guard.test.ts` (lock requested, missing target, lost actor access, last admin for all three changes, two admins allowed, promote and unban exempt), the action tests above, and two `purgeUser` tests (guard runs first; a refusing guard deletes nothing and refreshes nothing).

### M1, M2, M3, M4

- M1: `escapeLikePattern` and its test are gone; `lib/orbit/users.ts` uses `likeContains`. A test spies on `ilike` and asserts both calls get `%50\%\_a\\%` for `q = "50%_a\"`, and none for an empty `q`.
- M2: `parseOrbitUserListParams` strips every control character (below U+0020 and U+007F, NUL included) before trimming and capping at 100; tested, including NULs ahead of a 120-character string.
- M3: `app/api/admin/users/legacy-routes-removed.test.ts` pins that the folder holds only `[id]/impersonate` (plus this test) and that the four route files do not exist.
- M4: the impersonate route now returns 403 `"You can't impersonate your own account."` for yourself and 403 `"Admins can't be impersonated."` for an admin target, and 404 `"User not found."` for an unknown id (before, Better Auth's error became a 500). The `getAdminSession()` call is still the first await. Three new tests in the route test; the file now mocks `@/lib/db`. `allowImpersonatingAdmins: false` in `lib/auth.ts` is unchanged, so this is a second layer.

### M5: sessions opened as someone else survive a ban or delete (for Task 8's bug pair)

- Suggested pair title: `orbit-ban-and-delete-keep-impersonation-sessions`.
- Symptom: an admin is banned, or their account is deleted, or (as found while fixing) demoted. Everything they were doing as themselves ends at once, but a session they had already opened as another user (Impersonate) keeps working until it expires, up to 3600 seconds. Through that session the banned or removed admin still acts with the impersonated user's rights. The new "Impersonated by" column on the user detail page makes these rows visible.
- Root cause: Better Auth stores an impersonation as an ordinary `session` row whose `user_id` is the impersonated user and whose `impersonated_by` is the admin. The ban transaction in `toggleUserBanAction` and the auth-records step in `purgeUser` deleted sessions by `session.user_id = <banned user>` only, so rows where the banned user is `impersonated_by` were never matched. The legacy ban route had the same gap.
- Fix: `session` rows are deleted by `user_id = X OR impersonated_by = X` in the ban transaction and in `purgeUser` (same transaction, so self-service account deletion in `app/actions/profile.ts` gets it too). I also delete `impersonated_by = X` rows in the demotion transaction, since a demoted admin should lose that power at once; the review only named ban and delete, so tell me if you would rather leave demotion out.
- Tests: `app/actions/orbit-users.test.ts` and `lib/user-deletion.test.ts` render the delete condition with `PgDialect` and assert it names both `user_id` and `impersonated_by` with the right parameters; the demotion test asserts only `impersonated_by`.
- Not covered, noted for the owner: removing an admin's role by SQL or `scripts/create-admin.ts` bypasses all of this, and an impersonation session already open when a role is demoted by another path (none exists today) would not be closed.

### Other changes

`PurgeTransaction` (type of the `db.transaction` handle) is exported from `lib/user-deletion.ts`. The existing purge tests still pass unchanged apart from capturing the `where` argument.

### For Task 8 (docs)

- CLAUDE.md "Account Deletion" and "Legacy admin impersonation": deletion by an admin runs under the last-admin guard, and `purgeUser` ends sessions opened via `impersonated_by`. The impersonate route refuses an admin target and yourself with 403.
- `docs/authentication.md`: ban section should say sessions are removed by `user_id` and by `impersonated_by`.

---

## Fix round 2

Started with `git merge origin/feat/single-login` (Task 3 and 7 came in, no conflicts).

### Results

Docker, own volume (removed afterwards): `pnpm exec vitest run lib app/actions app/api "app/(orbit)" "app/(auth)" app/post-auth proxy.test.ts next.config.test.ts components/orbit` gave 257 files passed (7 skipped) and 4858 tests passed (17 skipped). That includes `route-guards.test.ts` and the auth tests. `pnpm typecheck` and `pnpm lint:tokens` are clean. The disabled-paths, guard and account-deletion tests were run red first (13 failures against the old list). The "db.select is not a function" lines in the output come from the auth tests' inert DB stand-in and are expected.

### 1. Better Auth admin HTTP routes bypassed every Orbit guard

**Critical check, answered.** In the installed Better Auth 1.7.29, `disabledPaths` is read only in the HTTP router's `onRequest` (`dist/api/index.mjs`, returns a plain 404). `auth.api.*` calls never pass through it, so server-side calls keep working. No different block was needed. Two proofs:

- Unit (`lib/auth-disabled-paths.test.ts`): over HTTP all 13 disabled admin routes answer 404; and `auth.api.impersonateUser`, `setRole`, `banUser` and `removeUser` called server-side with no session reject with `UNAUTHORIZED` (the endpoint's own session check), not `NOT_FOUND`. `/admin/stop-impersonating` and `/admin/has-permission` still reach their handlers over HTTP (not 404).
- Live, on the throwaway stack with a real signed-in admin: POST `/api/auth/admin/set-role`, `ban-user`, `remove-user`, `impersonate-user` and `list-user-sessions` all returned 404; POST `/api/admin/users/<id>/impersonate` returned 200 `{"url":"/"}` (the server-side `auth.api.impersonateUser` path); POST `/api/auth/admin/stop-impersonating` then returned 200.

**Change.** `DISABLED_AUTH_PATHS` now also lists `/admin/set-role`, `get-user`, `create-user`, `update-user`, `list-users`, `list-user-sessions`, `unban-user`, `ban-user`, `impersonate-user`, `revoke-user-session`, `revoke-user-sessions`, `remove-user`, `set-user-password` (names read from `dist/plugins/admin/routes.mjs`). Kept on purpose: `/admin/stop-impersonating` (the banner) and `/admin/has-permission`. I disabled the read-only `get-user` and `list-users` too (nothing calls them) and `list-user-sessions`, which returns live session tokens. A new test walks every `/admin/*` endpoint on `auth.api` and fails if one is neither disabled nor kept, so a Better Auth upgrade cannot silently add a bypass. `EXPECTED_DISABLED` in the test is updated. The comment block in `lib/auth-disabled-paths.ts` explains why.

**For Task 8 (bug pair `better-auth-admin-endpoints-bypass-orbit-guards`):**
- Symptom: any admin session (including a stolen one, or a script holding the session cookie) could POST to `/api/auth/admin/set-role`, `ban-user`, `unban-user`, `remove-user`, `impersonate-user`, `set-user-password`, `create-user`, `update-user`, `revoke-user-session(s)` and skip every rule Orbit enforces: the last live admin could be demoted, banned or deleted; `remove-user` skipped `purgeUser` (storage files, the FK-safe cleanup, agent claims); `ban-user` skipped the session cleanup (including sessions opened as someone else); `impersonate-user` skipped the `impersonation_started` audit row; none of these wrote an Orbit audit row; `list-user-sessions` returned live session tokens.
- Root cause: `lib/auth.ts` mounts Better Auth's `admin()` plugin only for impersonation, but the plugin registers all its endpoints on the public catch-all `app/api/auth/[...all]/route.ts`. `DISABLED_AUTH_PATHS` only listed the emailOTP routes, so the admin routes were reachable, and the app's guards live in Orbit's server actions, not in Better Auth.
- Fix: the thirteen admin routes above are added to `DISABLED_AUTH_PATHS` (HTTP router only); the impersonate route keeps calling `auth.api.impersonateUser` server-side.

### 2. The last live admin could delete their own account

`deleteAccountAction` (`app/actions/profile.ts`) now calls `assertNotLastAdminAccount(db, id)` before anything is deleted, then `purgeUser(..., { beforeDelete })` with the same guard under the row lock, and returns `{ error }` on refusal ("You are the only active admin. Make another user an admin before deleting your account."). `assertNotLastAdminAccount` is a new export of `lib/orbit/admin-change-guard.ts` that shares `lockLiveAdmins` with the Orbit guard and does not require the user to be an admin. I moved the `profile.account_deleted` audit row to after the purge so a refused deletion leaves no "Deleted account" row (`audit_logs.actor_id` has no FK, so a row for the deleted user is fine). Tests in `app/actions/profile-delete.test.ts`: early refusal deletes and audits nothing, a refusal raised inside the purge is reported and not audited, the locked re-check is wired with the transaction handle, other purge failures still throw, and audit runs only after the purge. The two existing `purgeUser` assertions now expect the third argument.

### 3. Guard SQL test

`lib/orbit/admin-change-guard.test.ts` records every builder call and asserts the live-admin query: `from`, `where`, `orderBy`, `for` in that order; the `where` rendered with `PgDialect` contains `"user"."role" = $1` and `"user"."banned" = $2` joined by `and` with params `["admin", false]`; `orderBy` is `user.id`; `for` is `"update"`. The same is asserted for the account-deletion variant. Dropping the role filter, the `banned = false` filter, the ordering or the lock now fails a test. I did not add a two-connection Postgres test: it would need a database in the unit run, and the lock behavior itself is Postgres's. Say so if you want an opt-in `*.pg.test.ts` gated on `DATABASE_URL`.

### For Task 8 (docs)

- CLAUDE.md "Auth": the `admin()` plugin's HTTP routes are all off except `stop-impersonating` and `has-permission`; impersonation starts from the server-side route. "Account Deletion": self-service deletion refuses the only live admin.
- `docs/authentication.md`: the table row for "Ban (legacy admin)" and the impersonation paragraph, plus a note that `/api/auth/admin/*` is disabled.
