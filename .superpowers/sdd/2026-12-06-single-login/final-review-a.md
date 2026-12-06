# Kanbanica 0.15.0 final review, part A: backend, auth and security

Branch feat/single-login at db71b50, against main 91ee9e0. Read-only review. Nothing was run on the host.

Scope note. The shared worktree already sits at 2138668 (merge of wt-15-task5, fix round 4). Files the auth, proxy, Orbit and support work touches are identical at both commits, so those findings hold at db71b50. For Task 5 pieces I used db71b50 (`git show db71b50:path`): there, migration 0048, the channel sweep and the stricter force delete are NOT present. See I2.

## Verdict

Request changes: 0 Critical, 2 Important, 6 Minor. The auth, proxy, return-path and last-admin work is sound end to end; the two Important items are a red CI test and a branch-state/docs mismatch, both cheap to fix.

## Critical

None.

I checked these end to end and found no hole:
- Proxy, `/post-auth` and `requireAdmin` form no loop. Signed out: `/orbit` goes to `/login?next=...`. Signed in as admin: `/post-auth` follows `next`. Signed in as non-admin, banned or demoted: `/post-auth` skips `next`, and `requireAdmin` sends non-admins to `/post-auth`, which never lands in Orbit. A stale cookie (present, session gone) passes the proxy, `requireAdmin` goes to `/login` with no `next`, and `/login` renders the form (it only redirects when a session exists). No loop. The cost is the lost `next`, which the docs state.
- `next` is read only through `parseSafePath`/`safeReturnPath` (`app/post-auth/page.tsx:29`, `app/(auth)/login/page.tsx:26`, `lib/profile-name.ts:17`). `/complete-profile` passes an array value to `parseSafePath(unknown)`, which returns null. `/post-auth` follows `/orbit` and `/admin` targets only after `liveAdminRow` (`app/post-auth/page.tsx:54-58`).
- Sign-up stays gated with password sign-in always on. `lib/auth.ts` is untouched: the `/sign-up/email` before-hook (line 368) and `validateUserInfoGate` stand. The form calls only `signIn.email` and `signIn.magicLink`. `/sign-in/email` never creates a user.
- Every `auth.api` admin call on the server is `impersonateUser` (`app/api/admin/users/[id]/impersonate/route.ts:66`). `disabledPaths` is enforced in the HTTP router only, and `lib/auth-disabled-paths.test.ts` proves 13 admin routes answer 404, `auth.api.*` still reaches the endpoints, and every plugin admin path is either listed or kept. The client uses only `authClient.admin.stopImpersonating` (`components/orbit/impersonation-banner.tsx:20`), which is kept.
- All 11 `app/api/admin/**` handlers call `getAdminSession()` first (one guard per exported handler, counted). All 19 Orbit pages and the Orbit layout call `requireAdmin()` before their data loads. All three Orbit user actions and `saveIntegrationSettingsAction` call `requireAdmin()` first. No client code calls a deleted route (grep of `/api/admin/` callers: workspaces, tickets, help, audit-log, impersonate only).
- Last-admin guard is correct under READ COMMITTED. Two admins demoting or banning each other: the second transaction waits on the row lock, re-checks the quals on the committed row version, no longer sees itself in the live set, and is refused with "Your admin access ended". `ORDER BY id FOR UPDATE` gives a stable lock order.
- Account deletion order is right: impersonation refusal, email confirm, sole-owner check, 10-minute re-auth, last-admin check, `purgeUser` (guard re-run first in its transaction, then the CLAUDE.md delete order, sessions by `user_id OR impersonated_by`), then audit. `audit_logs.actor_id` has no FK, so the audit after the purge is safe. `session.impersonated_by` is plain text with no FK.
- CI pg steps: at db71b50 there are 8 pg tests and 8 steps, each gated on its flag plus an explicit `DATABASE_URL`, each failing on skipped, failed or pending. The job-1 `pnpm test` sets neither, so they skip there. (At 2138668 a 9th, channel-attachment, is added with the same guard.)

## Important

### I1. `pnpm test` is red: `app/legacy-admin-removed.test.ts` flags `lib/auth-disabled-paths.ts`
- File: `app/legacy-admin-removed.test.ts:12-18` (pattern and `EXEMPT_FILES`), tripped by `lib/auth-disabled-paths.ts:20-21` (backticked `/admin/stop-impersonating`) and `:44-56` (`"/admin/set-role"` and 12 more).
- Failure: the pattern `["'`]/admin(/|["'`?])` matches the quoted Better Auth route names. Only `lib/return-path.ts` is exempt. CI job 1 runs `pnpm test`, so every PR run fails and the merge gate is closed. The ledger lists this as known; it is still red at db71b50 and at 2138668.
- Fix: add `"lib/auth-disabled-paths.ts"` to `EXEMPT_FILES` with a comment that these are Better Auth API route names, not links to removed pages. Do not loosen the regex.

### I2. At db71b50 the docs describe code that is not there, and one DEPLOYMENT sentence is wrong at every commit
- `DEPLOYMENT.md:667-683` (at db71b50) documents migration `0048_channel_attachment_pending` and "Workspace force delete is stricter (name required, 502 on a failed file delete)". At db71b50 there is no 0048 (`db/` has no change against main) and `app/api/admin/workspaces/[id]/route.ts` still uses `deleteFilesBestEffort` with no name check. Those pieces arrive only with the wt-15-task5 merge (present at 2138668).
- `DEPLOYMENT.md:672` says 0048 "deletes any `channel_message_attachment` row whose `message_id` is 'pending'". The migration at 2138668 is two statements: `SET LOCAL lock_timeout = '5s'` and `ALTER COLUMN "message_id" DROP NOT NULL`. There is no DELETE, and the sentence contradicts itself ("no such row can exist").
- Failure: a release cut from a tree without Task 5 ships an upgrade note for a migration that does not exist; a release with Task 5 ships a false description of the SQL.
- Fix: cut 0.15.0 only from a tree that contains T5 rounds 1-4 and re-run this review's T5-dependent checks there. Reword line 672 to: "Dropping NOT NULL is a metadata change with no table rewrite. No rows are changed." (or add the DELETE to the migration if a cleanup is wanted, and keep the sentence).

## Minor

### M1. `disabledPaths` is proven only for the exact path
- `lib/auth-disabled-paths.test.ts:84` (the `it.each`). Better Auth matches `disabledPaths` by string equality in `onRequest`, while the router decides the route. I could not read the installed Better Auth (no `node_modules` on the host), so I cannot say whether `/api/auth/admin/ban-user/` (trailing slash), `//` or a differently cased path reaches the handler.
- Fix: add cases to the test that POST the 13 paths with a trailing slash and a doubled slash and assert 404 (or, for a miss, that the response is not a handler answer). If any passes, set `advanced.skipTrailingSlashes` in `lib/auth.ts` or normalize the path in the existing `before` hook.

### M2. Admin list routes still 500 on bad input and treat `%`/`_` as wildcards
- `app/api/admin/workspaces/route.ts:14-22`, `app/api/admin/tickets/route.ts:14-27`, `app/api/admin/audit-log/route.ts:15-19`. `Number.parseInt("abc")` is NaN, `Math.max(1, NaN)` is NaN, and the offset becomes NaN, so `?page=abc` is a 500. `?search=%00` is a Postgres error (a NUL byte) and a 500. Workspaces and tickets use `%${search}%` unescaped (audit-log alone uses `likeContains`). Admin-only and pre-existing, but the Orbit users list got a parser for exactly this.
- Fix: one small `parsePage`/`cleanSearch` helper (digits only, 1..1,000,000, strip control characters, cap 100) used by the three routes, and `likeContains` in the two searches.

### M3. "Ask your admin to reset it" promises a tool that does not exist
- `lib/login-form-layout.ts:15-16` (`ADMIN_RESET_NOTE`), shown in production without SMTP. The only admin route that set a password, `/api/auth/admin/set-user-password`, is now disabled (`lib/auth-disabled-paths.ts:56`), and Orbit has no set-password action. The CLI `create-admin` would make the person an admin. A regular user who forgets a password on an SMTP-less production instance has no recovery, and the form says there is one.
- Fix (copy, no feature): "Forgot your password? Ask whoever runs this instance for help signing in." and say in DEPLOYMENT § 5 that on an instance without SMTP only an admin account can be reset (CLI), and users sign in with Google or get SMTP configured. A real fix is an Orbit "Set a temporary password" action calling `auth.api.setUserPassword` server-side (not blocked by `disabledPaths`) with `requireAdmin`, an audit row and session revocation; that is a feature, not a patch.

### M4. The last-admin lock blocks foreign-key inserts for admin rows during a purge
- `lib/orbit/admin-change-guard.ts:13` (`.for("update")`). `FOR UPDATE` on every live admin row conflicts with the `FOR KEY SHARE` lock Postgres takes for foreign-key inserts, so while `purgeUser` runs (the guard is its first statement, and the transaction lasts the whole purge) an admin sign-in (a `session` insert) or any insert referencing an admin user waits. `assertNotLastAdminAccount` does the same for any user deleting their own account. Seconds at worst, but avoidable.
- Fix: `.for("no key update")`. It still self-conflicts (the guards serialize), still conflicts with the role/ban UPDATE and the user DELETE, and does not block key-share inserts. Update `admin-change-guard.test.ts`, which records the `for` call.

### M5. The lock behavior is proven only against a mock
- `lib/orbit/admin-change-guard.test.ts` uses a fake executor that records builder calls. It proves the query shape, not that two real transactions end with one admin left. CI has an opt-in pg step for every other SQL-decided rule.
- Fix: `lib/orbit/admin-change-guard.pg.test.ts` gated on `ADMIN_GUARD_PG_TEST=1` plus an explicit `DATABASE_URL` (same guard as the others), two connections demoting each other with the first held open, assert exactly one refusal and one live admin; add the matching CI step with the skipped/failed/pending check.

### M6. Password sign-in is now the front door, with only an IP-keyed in-memory throttle
- `lib/auth.ts:340-350`: `/sign-in/email` is 10 per 60 s per IP, in memory (resets on restart, per instance). There is no per-account counter, unlike `/sign-in/email-otp` (`canVerifyLoginCode`). Server behavior is unchanged from before (the route was always open, and `/admin/login` used it), but `/login` now invites password guessing for admin accounts too.
- Fix: a per-email failure counter in the existing `before` hook for `/sign-in/email` (same shape as `canVerifyLoginCode`), refusing with `TOO_MANY_REQUESTS` after about 10 failures in 10 minutes, cleared on success.

## Release text

Facts CHANGELOG and DEPLOYMENT must state (all verified in code unless marked):

Login and auth
1. `/login` always shows email and password with "Sign in". "Email me a magic link instead" shows when SMTP is configured or the app is not in production. "Forgot password?" shows whenever SMTP is configured. Subtitle and wrong-password hint depend on the same flags. Google unchanged.
2. Sign-up is unchanged: the switch is labeled "Open sign-up" (Orbit, Settings, Authentication); the form never creates an account; `/signup` still 404s while it is off.
3. `/forgot-password` and `/reset-password` now follow SMTP only. Upgrade effect: an invite-only instance with SMTP now exposes them (they were 404). A reset for an account with no password creates one (proves inbox ownership, never creates a user; unknown emails get the generic answer and nothing is sent).
4. The return path: `?next=` is accepted only as a same-origin path, blocked for auth and API targets, and followed by `/post-auth` only; `/orbit` and `/admin` targets only for a live admin (role and ban re-read from the database). A pending invite or join link wins over `next`. `next` is lost on the cross-browser code page and on auth error callbacks.
5. `proxy.ts` sends `/orbit` requests with no session cookie to `/login?next=<path>`. The redirect is built on `APP_URL`, so `APP_URL` must be the public address; in development with `APP_URL` unset it points at `http://localhost:3000`. A present but expired cookie goes to `/login` without `next`.
6. Security fix: the `/complete-profile` open redirect (`/\evil.com`, `/..//evil.com`) is closed; `parseSafePath` validates the normalized output.

Admin panel
7. `/admin` is gone. Every `/admin/*` URL answers 307 to its Orbit page (list in `docs/authentication.md`); `/admin/login` goes to `/login`, to `/login?next=%2Forbit` when it carried no `next`. `/api/admin/**` is not redirected. A reverse-proxy rule for `/admin` can go.
8. Orbit now has Users (search, status filter, paging, detail with workspaces, active sessions and impersonation), Workspaces, Analytics, Audit log, Tickets, Help center, and the sidebar groups them. "Admin Console" is the entry from both app shells.
9. Removed API routes (404 now): `GET /api/admin/dashboard`, `GET /api/admin/analytics/feature-usage`, `GET /api/admin/users`, `GET` and `DELETE /api/admin/users/[id]`, `POST .../ban`, `POST .../unban`. Only browser sessions could call them. The ticket `assign` route stays, validates that the target is a live admin, and has no UI.
10. Better Auth's admin HTTP routes under `/api/auth/admin/` now answer 404 except `stop-impersonating` and `has-permission`: `set-role`, `get-user`, `create-user`, `update-user`, `list-users`, `list-user-sessions`, `unban-user`, `ban-user`, `impersonate-user`, `revoke-user-session`, `revoke-user-sessions`, `remove-user`, `set-user-password`. Any script that used them must use Orbit. Reason: they bypassed the last-admin guard, the audit row and the impersonation-session cleanup, and `list-user-sessions` returned live tokens.
11. Last-admin rule: the last live admin (role admin, not banned) cannot be demoted, banned or deleted from Orbit, and cannot delete their own account from Profile; each refusal shows a message and writes nothing. Checked under a row lock, so two admins acting at once cannot remove each other. Recovery for an instance with no admin is unchanged: `pnpm make:admin` and `pnpm create:admin`.
12. Ban, demote and delete (Orbit and self-service) also end sessions the person opened while impersonating someone (`impersonated_by`), not only their own.
13. Impersonation: starts from Orbit, Users, a user. Refused (403) for yourself and for admins; lasts 1 hour; "Exit impersonation" returns to that user's Orbit page; the banner shows only inside workspace pages (known limitation). The route returns `{ url: "/" }` and never a token.

Other fixes in the release
14. `/dashboard` no longer shows the instance-wide "Recent Email Outbox" to every signed-in user (admins see it in Orbit, Email).
15. Workspace force-delete email escapes the workspace name and reason (HTML). At db71b50 it deletes task and channel files best-effort before the rows; with T5 rounds 2-4 it requires the typed name and answers 502 without deleting when a file cannot be removed (state whichever is in the final tree).
16. Support: ticket numbers work on a fresh database (upsert; the old UPDATE threw), the open-ticket limit is atomic, `GET /api/support/tickets/[id]` no longer returns `assignedTo` or reply author ids, admin JSON routes answer 400 on bad bodies, help articles validate input, `isPublished` on create, an empty slug cannot clash, a slug race answers 409.
17. Audit-log search treats `%` and `_` literally.

Upgrade facts
18. No schema change from the auth and Orbit work. The only migration is 0048 (`channel_message_attachment.message_id` nullable, first statement `SET LOCAL lock_timeout = '5s'`, metadata-only change), and only if the T5 merge is in the release tree. Correct the DEPLOYMENT sentence that says it deletes rows (I2).
19. Existing sessions, cookies and `.env` need no change. Sign-in, sessions and the admin role model are unchanged.
20. New CI gate: a `SUPPORT_TICKET_PG_TEST` step (and the channel-attachment step with T5).
21. Known limits to state: banner only inside workspace pages; `next` lost on the cross-browser code page, error callbacks and an expired cookie; sign-in throttle is per IP and in memory (M6); on an instance without SMTP in production there is no self-service password reset (M3).
