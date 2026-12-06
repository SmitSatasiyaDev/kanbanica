# Solution: lock the live admins and refuse the last one

## What changed

A new function, `assertAdminChangeAllowed` (`lib/orbit/admin-change-guard.ts`), is the first statement of the transaction in each of the three actions. It selects every live admin row (`role` is admin and not banned) with `FOR NO KEY UPDATE`, ordered by id so two callers cannot deadlock. That lock conflicts with another guard call, with the role and ban `UPDATE` and with a user `DELETE`, which is all the guard needs. A plain `FOR UPDATE` would also block the key-share lock a session insert takes, so an admin's sign-in would wait for a whole account purge. It then throws `AdminChangeError` when:

- the target does not exist ("User not found."),
- the acting admin is not in the locked set any more ("Your admin access ended. Reload the page to sign in again."), or
- a demote, ban or delete would remove the only live admin ("This is the last active admin. Make another user an admin before ...").

The actions catch `AdminChangeError` and return `{ error }`, which the Orbit forms show. Nothing is written or audited on a refusal. The role and ban actions now run inside a transaction. `deleteUserAction` calls the guard once before it removes the avatar file, so a refusal does not cost the user their picture, and again inside `purgeUser`'s transaction through a new `beforeDelete` option. Self demotion, self ban and self delete are still refused up front, now with a message.

## Files touched

- `lib/orbit/admin-change-guard.ts`, `lib/orbit/admin-change-guard.test.ts`
- `app/actions/orbit-users.ts`, `app/actions/orbit-users.test.ts`
- `lib/user-deletion.ts` (the `beforeDelete` option), `lib/user-deletion.test.ts`
- `components/orbit/user-actions.tsx` (shows the returned error)
- `lib/orbit/admin-change-guard.pg.test.ts`: an opt-in test on a real Postgres (set `ADMIN_GUARD_PG_TEST=1` and an explicit `DATABASE_URL`; it refuses to run on a database that holds another live admin; a CI step runs it). Two connections: one admin demotes the other while the other demotes them, the second waits and is refused, and exactly one admin is left. The last admin can't be demoted twice, and a session insert (a sign-in) is not blocked while the guard lock is held.

## Why it works

With the rows locked, a second admin who acts at the same moment waits for the first transaction to commit. It then reads the new state, finds its own admin row no longer matches, and is refused. At least one live admin always remains.
