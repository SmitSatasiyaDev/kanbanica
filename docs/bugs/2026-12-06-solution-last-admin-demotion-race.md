# Solution: lock the live admins and refuse the last one

## What changed

A new function, `assertAdminChangeAllowed` (`lib/orbit/admin-change-guard.ts`), is the first statement of the transaction in each of the three actions. It selects every live admin row (`role` is admin and not banned) with `FOR UPDATE`, ordered by id so two callers cannot deadlock. It then throws `AdminChangeError` when:

- the target does not exist ("User not found."),
- the acting admin is not in the locked set any more ("Your admin access ended. Reload the page to sign in again."), or
- a demote, ban or delete would remove the only live admin ("This is the last active admin. Make another user an admin before ...").

The actions catch `AdminChangeError` and return `{ error }`, which the Orbit forms show. Nothing is written or audited on a refusal. The role and ban actions now run inside a transaction. `deleteUserAction` calls the guard once before it removes the avatar file, so a refusal does not cost the user their picture, and again inside `purgeUser`'s transaction through a new `beforeDelete` option. Self demotion, self ban and self delete are still refused up front, now with a message.

## Files touched

- `lib/orbit/admin-change-guard.ts`, `lib/orbit/admin-change-guard.test.ts`
- `app/actions/orbit-users.ts`, `app/actions/orbit-users.test.ts`
- `lib/user-deletion.ts` (the `beforeDelete` option), `lib/user-deletion.test.ts`
- `components/orbit/user-actions.tsx` (shows the returned error)

## Why it works

With the rows locked, a second admin who acts at the same moment waits for the first transaction to commit. It then reads the new state, finds its own admin row no longer matches, and is refused. At least one live admin always remains.
