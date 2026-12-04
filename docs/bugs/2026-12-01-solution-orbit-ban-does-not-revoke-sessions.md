# Solution: revoke sessions when an Orbit ban is applied

## What changed

`toggleUserBanAction` in `app/actions/orbit-users.ts` now runs the user update inside `db.transaction`. When `banned` is `true`, the same transaction also runs `delete from session where user_id = <target>`. Unbanning only clears the flag and never touches sessions.

Unchanged: the self-ban guard (`userId === admin.user.id && banned` returns early before any write), the `audit(...)` call (still written after the transaction), the `revalidatePath("/orbit/users")` call, and the function signature and `Promise<void>` return.

Files touched:

- `app/actions/orbit-users.ts`
- `app/actions/orbit-users.test.ts` (new regression test)
- these two bug docs

## Why this approach

Two options were considered: delete the `session` rows directly, or call `auth.api.banUser` with the request headers.

Direct deletion was chosen because:

- It matches the legacy `app/api/admin/users/[id]/ban/route.ts`, which already does it.
- It is atomic: the flag and the session deletion commit together, so there is never a banned user with live sessions.
- `auth.api.banUser` would run its own admin permission check on top of `requireAdmin()`, depend on request headers and the plugin's role mapping, and set its own `banReason`/`banExpires` semantics. It would also split the work across two writers and make the self-ban guard and `Disabled by Orbit admin` reason harder to preserve.

## Why it works

Every request resolves its session from the `session` table (after the cookie cache window). With the rows deleted, `getSession` returns no session, so pages, actions, API routes and SSE reconnects are refused and the user is signed out.

Accepted limitation: with `cookieCache.maxAge` of 60 seconds in `lib/auth.ts`, a revoked session can survive up to 60 seconds. That is out of scope here.

## Test

`app/actions/orbit-users.test.ts` mocks `db`, `requireAdmin` and `audit`, and checks that:

- banning updates the user and deletes from `session`;
- unbanning updates the user and deletes nothing;
- self-ban is a no-op (no update, no delete, no audit).

The ban test failed before the change (no session delete) and passes after.
