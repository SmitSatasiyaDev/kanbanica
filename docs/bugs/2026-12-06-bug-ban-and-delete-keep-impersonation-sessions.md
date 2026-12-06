# Bug: banning, demoting or deleting an admin left the sessions they had opened as other users

## Symptom

An admin starts an impersonation session as another user. The admin is then banned, demoted or deleted from Orbit. The impersonation session keeps working for up to an hour after that, so a person who has lost their admin powers is still signed in as someone else, with that user's access.

## Where

- `toggleUserBanAction` and `setUserRoleAction` in `app/actions/orbit-users.ts`.
- `purgeUser` in `lib/user-deletion.ts`.

## Root cause

An impersonation session is a `session` row whose `user_id` is the person being impersonated and whose `impersonated_by` holds the admin's id. Ban and `purgeUser` deleted sessions with `where user_id = <the banned or deleted user>`. That removes the sessions of the admin, but not the rows that name the admin only in `impersonated_by`. Demoting an admin deleted nothing. Those rows lived until they expired (3600 s, `impersonationSessionDuration`) or until the `impersonation.cleanup` job, which runs every 5 minutes, removed them after an hour. The Orbit user page lists them in its "Impersonated by" column, which made the gap visible.
