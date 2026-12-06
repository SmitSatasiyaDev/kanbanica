# Bug: the only live admin could delete their own account

## Symptom

On the Profile page, the only live admin could delete their own account. The instance was left with no admin, and only `pnpm create:admin` or `pnpm make:admin` on the server could repair it.

## Where

`deleteAccountAction` in `app/actions/profile.ts`.

## Root cause

Orbit refuses to delete the last admin, but account deletion from the Profile page is a separate path. It checked the sole-owner rule for workspaces and the recent sign-in, and never asked whether the user was the last live admin.
