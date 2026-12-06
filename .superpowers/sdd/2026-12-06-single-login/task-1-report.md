# Task 1 report: return path, proxy, legacy redirects, live admin check, /post-auth, /dashboard leak

Branch `wt-15-task1`, base `origin/main` (91ee9e0). Status: done.

## Files

Created: `lib/return-path.ts`, `lib/return-path.test.ts`, `lib/profile-name.test.ts`, `proxy.ts`, `proxy.test.ts`, `next.config.test.ts`, `app/post-auth/post-auth-next.test.ts`, `app/api/admin/route-guards.test.ts`, `app/dashboard/page.test.ts`.

Modified: `lib/profile-name.ts`, `lib/admin-auth.ts`, `lib/admin-auth.test.ts`, `lib/authz.ts`, `lib/authz.test.ts`, `next.config.mjs`, `app/post-auth/page.tsx`, `app/post-auth/post-auth-invite.test.ts`, `app/dashboard/page.tsx` (Ruling L2).

## Interfaces exported (as published in the brief)

- `lib/return-path.ts`: `RETURN_PATH_MAX_LENGTH`, `parseSafePath`, `safeReturnPath`, `isAdminOnlyPath`, `postAuthUrl`, `loginUrl`, `singleParam`.
- `lib/admin-auth.ts`: `type LiveAdmin`, `liveAdminRow(userId)`, `getAdminSession()` (unchanged signature, now calls `liveAdminRow`).
- `lib/authz.ts`: `requireAdmin()` unchanged signature, now calls `liveAdminRow`; a non-admin goes to `/post-auth`.
- `proxy.ts`: `proxy(request)`, `config.matcher = ["/orbit", "/orbit/:path*"]`.
- `app/post-auth/page.tsx`: `PostAuthPage({ searchParams })`.

## Tests (run in Docker, own node_modules volume)

- Red first: all new and changed tests failed (missing module, `liveAdminRow is not a function`, `/dashboard` vs `/post-auth`, backslash path accepted). The `/dashboard` test was also checked red against the old page (2 failures), then green after the fix.
- Green: `pnpm vitest run lib/return-path.test.ts lib/profile-name.test.ts next.config.test.ts proxy.test.ts lib/admin-auth.test.ts lib/authz.test.ts app/post-auth app/api/admin/route-guards.test.ts app/dashboard` -> 10 files, 44 tests passed.
- Neighbours: `app/page-auth-guards.test.ts`, `app/actions/orbit-users.test.ts`, `app/actions/integrations.test.ts`, `app/api/admin`, `app/(auth)` -> 8 files, 68 tests passed.
- `pnpm typecheck` clean. `pnpm lint:tokens` clean.
- `pnpm build` succeeded (build env vars). The route summary lists `ƒ Proxy (Middleware)`, so `proxy.ts` is recognized with no rename needed.
- Biome on touched files: the only remaining findings are `lint/style/useImportsFirst` on test files that put `vi.mock` before the import under test (same pattern as the existing `post-auth-invite.test.ts`), plus one in `app/dashboard/profile/page.tsx` which this task does not touch.
- Not run: the full `pnpm test` suite (dispatch rule: CI runs it on the PR).

## Deviations and notes

- `app/dashboard/page.tsx` (Ruling L2): removed the instance-wide "Recent Email Outbox" card and its `emailOutbox` query. The page now reads only the viewer's own audit entries. Added `app/dashboard/page.test.ts` (outbox is never read; source has no `emailOutbox`). The remaining audit card is a single column now (`grid gap-4`).
- The route-guards regex uses a non-capturing group (`(?:GET|POST|...)`) and the `u` flag, to satisfy biome's named-group rule without a named group (tsconfig target ES2017 rejects them). Counts are the same as the brief's regex.
- `parseSafePath` iterates code points for the control-character check (biome forbids `i++`); behavior is identical for the checked range.
- The `post-auth-next` test mocks `@/lib/db` with a chain that returns one membership, so "reaches the landing logic" is asserted as `/wsA/spA`.
- No `// SWAP` stand-ins. No dependency on Task 2.
- `/post-auth` reads `next` before `redirectToSetupIfNeeded()`; that does not change the order of the redirects themselves.

## For the docs task (Task 8)

- Bug pair `dashboard-shows-instance-email-subjects`: any signed-in user saw the five newest outbox subjects of the whole instance on `/dashboard`; the panel is removed (Orbit -> Email still shows the outbox to admins).
- Bug pair for the `/complete-profile` open redirect: `safeNextPath` accepted `/\evil.com`, which browsers resolve to `//evil.com`; it now uses `parseSafePath`.
- `docs/authentication.md` and CLAUDE.md "Auth": `/post-auth?next=` is the only place that follows a return path; `/orbit` and `/admin` targets are followed only for a live admin (`liveAdminRow`); `proxy.ts` sends cookie-less `/orbit` requests to `/login?next=`; `requireAdmin()` sends a non-admin to `/post-auth` (not `/dashboard`); `next.config.mjs` `redirects()` maps legacy `/admin/*` (307).
- Project map line: `proxy.ts` (root; Next 16 middleware, matcher `/orbit`) + `lib/return-path.ts` (return-path rules; `/post-auth` is the only follower) + `liveAdminRow` in `lib/admin-auth.ts` (the one live admin check, used by `getAdminSession`, `requireAdmin`, `/post-auth`).
