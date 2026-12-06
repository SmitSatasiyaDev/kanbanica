# Solution: the same last-admin check, on the Profile delete path

## What changed

`deleteAccountAction` calls `assertNotLastAdminAccount(db, userId)` (`lib/orbit/admin-change-guard.ts`) before anything is deleted, and again inside the `purgeUser` transaction through the `beforeDelete` option, under the same row lock Orbit uses. On a refusal it returns `{ error: "You are the only active admin. Make another user an admin before deleting your account." }`. The function shares its lock with the Orbit guard and does not require the user to be an admin. The `profile.account_deleted` audit entry is now written after the purge, so a refused deletion leaves no "account deleted" row.

## Files touched

- `app/actions/profile.ts`, `app/actions/profile-delete.test.ts`
- `lib/orbit/admin-change-guard.ts`, `lib/orbit/admin-change-guard.test.ts`

## Why it works

Both ways of removing an admin account now run the same check under the same lock, so the last live admin is protected whichever path is used. The tests cover an early refusal that deletes and audits nothing, a refusal raised inside the purge, the locked re-check wired to the transaction, and that other purge failures still throw.
