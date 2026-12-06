# Bug: Better Auth's admin endpoints let any admin session skip every Orbit rule

## Symptom

Any admin session, a stolen one included, or a script holding the session cookie, could POST straight to `/api/auth/admin/set-role`, `ban-user`, `unban-user`, `remove-user`, `impersonate-user`, `set-user-password`, `create-user`, `update-user`, `revoke-user-session` or `revoke-user-sessions`. Those calls skipped the rules Orbit enforces:

- The last live admin could be demoted, banned or deleted.
- `remove-user` skipped `purgeUser`: the storage files, the foreign-key-safe cleanup and the agent claims.
- `ban-user` skipped the session cleanup, including sessions the user opened as someone else.
- `impersonate-user` wrote no `impersonation_started` audit row.
- None of them wrote an Orbit audit row.
- `list-user-sessions` returned live session tokens.

## Where

`lib/auth.ts`, which mounts Better Auth's `admin()` plugin, and `lib/auth-disabled-paths.ts`, which lists the routes the HTTP router must refuse. The public catch-all is `app/api/auth/[...all]/route.ts`.

## Root cause

The `admin()` plugin is mounted only so impersonation works, but it registers all of its endpoints on the public catch-all route. `DISABLED_AUTH_PATHS` listed only the email-OTP routes, so the admin routes answered over HTTP. The app's guards (the last-admin check, session cleanup, `purgeUser`, auditing) live in Orbit's server actions, and Better Auth knows nothing about them.
