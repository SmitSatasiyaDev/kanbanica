# Solution: switch the admin routes off at the HTTP router

## What changed

`DISABLED_AUTH_PATHS` (`lib/auth-disabled-paths.ts`) now also lists `/admin/set-role`, `get-user`, `create-user`, `update-user`, `list-users`, `list-user-sessions`, `unban-user`, `ban-user`, `impersonate-user`, `revoke-user-session`, `revoke-user-sessions`, `remove-user` and `set-user-password`. Better Auth passes the list as `disabledPaths`, and its HTTP router answers 404 for each one.

Two admin routes stay on purpose: `/admin/stop-impersonating`, which the "Exit impersonation" banner calls, and `/admin/has-permission`, which is read-only and answers only about the caller. The read-only `get-user` and `list-users` are off too, because nothing calls them, and `list-user-sessions` because it returns live session tokens.

Server-side calls are not affected. In Better Auth 1.7.29 `disabledPaths` is read only in the HTTP router's `onRequest`, so `auth.api.impersonateUser`, which `app/api/admin/users/[id]/impersonate/route.ts` calls, keeps working.

## Files touched

- `lib/auth-disabled-paths.ts`
- `lib/auth-disabled-paths.test.ts`: over HTTP all 13 routes answer 404, `auth.api.impersonateUser`, `setRole`, `banUser` and `removeUser` called server-side with no session fail with `UNAUTHORIZED` (the endpoint's own check, not `NOT_FOUND`), and `stop-impersonating` and `has-permission` still reach their handlers. A test walks every `/admin/*` endpoint that `auth.api` registers and fails if one is neither disabled nor kept, so a Better Auth upgrade cannot add a bypass without a test failing.
## Why it works

Orbit's server actions are now the only way to change an admin account, so the last-admin guard, the session cleanup and the audit row apply to every change. On a live stack, POSTs to `set-role`, `ban-user`, `remove-user`, `impersonate-user` and `list-user-sessions` returned 404, and the Orbit impersonate route still returned 200 `{ "url": "/" }`.
