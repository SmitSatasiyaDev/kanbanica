# Solution: end sessions by `impersonated_by` too

## What changed

- `toggleUserBanAction` deletes `session` rows where `user_id` is the target or `impersonated_by` is the target, in the same transaction as the ban.
- `setUserRoleAction` deletes the rows where `impersonated_by` is the target when the new role is not admin, in the same transaction as the role change.
- `purgeUser` deletes the same two kinds of row when it removes a user. It is also the account deletion path of the profile page, so a person who deletes their own account loses the sessions they opened as someone else.

## Files touched

- `app/actions/orbit-users.ts`
- `lib/user-deletion.ts`
- `app/actions/orbit-users.test.ts`, `lib/user-deletion.test.ts`: the tests render the delete conditions and check that `impersonated_by` is part of them

## Why it works

Each change that takes admin powers away now also ends what those powers opened, in the one transaction, so there is no window in which the account is changed and its impersonation sessions remain. The `impersonation.cleanup` job stays as the fallback for sessions that simply age out.
