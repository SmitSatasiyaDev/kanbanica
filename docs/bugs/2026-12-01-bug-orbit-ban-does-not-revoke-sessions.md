# Bug: banning a user in Orbit does not end their sessions

## Symptom

An Orbit admin bans a user (Orbit -> Users -> Ban). The user's account shows as banned, but anyone already signed in as that user keeps full access: pages, server actions, API routes and the SSE stream all keep working until the session expires. With Better Auth's default sliding session this can be up to 7 days.

## Where it happened

`toggleUserBanAction` in `app/actions/orbit-users.ts`. It only updated `user.banned` and `user.banReason`.

## Root cause

Better Auth's admin plugin only blocks session creation for banned users (a sign-in attempt is refused). `auth.api.getSession` does not re-check `banned` for an existing session. Setting the `banned` flag therefore stops new sign-ins but leaves every existing `session` row valid.

The legacy admin route `app/api/admin/users/[id]/ban/route.ts` already did this correctly: it updates the user and then deletes the user's `session` rows. The Orbit action, which replaced it as the canonical admin panel, never copied that second step.

## Other ban paths checked

A grep for `banned:`, `banned =`, `banUser` and `ban-user` across `app/`, `lib/` and `components/` found only two writers of `user.banned`:

- `app/actions/orbit-users.ts` (this bug, fixed).
- `app/api/admin/users/[id]/ban/route.ts` (legacy, already deletes sessions).

`app/api/admin/users/[id]/unban/route.ts` only clears the flag, which must not touch sessions. No Better Auth admin `banUser` call exists in the app. No other path was affected.

## Known limitation (accepted, out of scope)

`lib/auth.ts` enables `cookieCache` with `maxAge: 60`. Session cookies are validated from the signed cookie for up to 60 seconds without a DB lookup, so a revoked session can keep working for up to 60 seconds after the ban. This is accepted.
