**Verdict: approve with fixes. Nothing Critical. Two Important gaps (tests, last-admin rule) need fixing before merge.** I read files only and ran no commands on the host.

Skills used: none matched.

## Spec compliance (brief)

- ✅ Files and interfaces match the brief: `parseOrbitUserListParams`, `ORBIT_USERS_PAGE_SIZE = 50`, `listOrbitUsers`, `getOrbitUserDetail`, `UserImpersonateButton`, and `afterDeleteHref`.
- ✅ The tests the brief names exist: params (defaults, trim and cap at 100, bad page, arrays), `users.test.ts`, and `page.test.ts` (`requireAdmin` then read, `notFound`, plus a signed-out case).
- ✅ The four routes are deleted and `impersonate/` stays. `app/api/admin/users/` now holds only `[id]/impersonate`.
- ✅ The Task 2 stand-ins are swapped for the real `OrbitPageHeader` and `OrbitPagination`.
- ✅ `revalidatePath("/orbit/users", "layout")` ×3 is in, and the tests assert it.
- ✅ Acceptance holds. Search, status filter, paging, sessions, workspaces, ban reason, impersonate and delete all remain. Sessions now show only unexpired ones, as Ruling 12 says.
- ⚠️ `route-guards.test.ts` is not in this tree, so the deletions were not checked against it. I could not check it either.

## Review focus

1. **Live admin check: ✅.**
   - Both pages and all three actions call `requireAdmin()` first. It re-reads `role` and `banned` from the `user` row (`lib/authz.ts:21-47`).
   - The impersonate route uses `getAdminSession()`, which does the same.
   - No session-revoke action exists in this change.
   - In this tree `requireAdmin` still redirects to `/dashboard`. Ruling 9 changes that in Task 1.
2. **No secrets to the client: ✅.**
   - The session select lists explicit columns, so `session.token` is never read (`lib/orbit/users.ts:1938-1950`). The legacy route returned the token.
   - The row mapping also drops it, and a test covers that.
   - The detail page passes only `role`, `id`, `email` and `banned` to client components.
   - The `user` table has no secret columns.
3. **Self-protection: ✅ on the server, but see I1 and I2.**
   - Demoting yourself is refused (`orbit-users.ts:20`). Banning yourself is refused (`:48`). Deleting yourself is refused (`:88`).
   - The UI hiding is only a convenience.
4. **Impersonation: ✅ unchanged.**
   - The route is not in the diff, so the Origin check stays and it still returns `{ url: "/" }` and forwards cookies.
   - The route test already pins the 403 for a foreign Origin and the no-token response.
   - Only a live admin can start it.
   - The admin-target refusal comes from `allowImpersonatingAdmins: false` in `lib/auth.ts:229`. The button is also hidden for admin targets and for yourself.
   - The banner exits to `/orbit/users/${userId}`. The layout passes `session.user.id`, which is the impersonated user's id.
5. **Delete: ✅.**
   - `deleteUserAction` blocks a sole workspace owner, then calls `purgeUser`.
   - `purgeUser` deletes the avatar from storage first (non-fatal), then runs the transaction.
   - The audit is written after the purge. `audit()` swallows its own errors, so this is fine.
6. **Search input: ✅ with caveats.**
   - `%`, `_` and `\` are escaped, and the pattern is bound as a parameter. Postgres's default LIKE escape is backslash, so it works.
   - `q` is capped at 100 characters. `page` must match `^\d{1,7}$` and be at most 1,000,000. A page past the end redirects to the last page.
   - The `redirect()` builds its URL from the parsed params, not the raw query. No SQL is built from strings.
7. **Nothing calls the deleted routes: ✅.**
   - The only live caller of `/api/admin/users/…` is the impersonate button.
   - The other hits are docs (Task 8), bug history files and test strings.
8. **Tests fail without the change: ✅ for the new code, ❌ for the self-protection invariants (I1).**

## Findings

### Critical
None.

### Important

**I1. Self-protection and sole-owner guards have no tests.**
- Where: `app/actions/orbit-users.test.ts`. Only the self-ban no-op is pinned.
- Why it matters: the four deleted routes are gone, so these actions are now the only path. Removing any of the guards below breaks no test.
  - self-demote (`orbit-users.ts:20`)
  - self-delete (`:88`)
  - the sole-owner 409 block (`:102`)
  - `purgeUser` receiving `targetUser.image`
  - "`requireAdmin` rejects, so no write happens"
- Fix: add these tests.
  - `setUserRoleAction` with `userId` of the caller and `role=user` does not call `update` or `audit`.
  - `deleteUserAction("admin1")` returns the error and does not call `purgeUser`.
  - With `soleOwnedWorkspacesMock` returning `["w1"]`, the action returns the error and calls neither `purgeUser` nor `audit`.
  - A successful delete calls `purgeUser("target1", null)`.
  - With `requireAdminMock` rejecting, each of the three actions leaves `updateMock`, `deleteMock` and `transactionMock` untouched.

**I2. "Last admin can't be demoted" holds only by accident.**
- Where: `setUserRoleAction`, `app/actions/orbit-users.ts:12-27`.
- Why it matters: one live admin always remains because the caller can't demote or ban themselves. That breaks when admins A and B act on each other at the same time. Both `requireAdmin` checks pass and both updates run, leaving zero admins. Recovery needs `scripts/create-admin.ts`. Ban and delete have the same shape. The action also never checks that the target exists, so a nonexistent id still writes an audit row.
- Fix: run role demotion in a transaction. Select the live admin rows `FOR UPDATE` (`role = admin AND banned = false`), refuse when the target is the only one, and return a clear no-op otherwise. Add a test for it.

### Minor

- **M1. Duplicated LIKE helper.** `lib/orbit/user-list-params.ts:1665` defines `escapeLikePattern`, and `lib/like.ts` (`escapeLike`, `likeContains`) now exists on `feat/single-login`. Fix: delete the local helper and its test, and use `likeContains(p.q)` in `lib/orbit/users.ts:1889`. No test proves `listOrbitUsers` applies the escape, because the mock can't see the SQL. After the swap, spy on `ilike` from `drizzle-orm` and assert the argument is `%50\\%%` for `q = "50%"`.
- **M2. A NUL byte in `q` gives a 500.** `?q=%00` reaches Postgres as a text parameter, which rejects `0x00`. Impact is small because it is admin-only. Fix: strip control characters in `parseOrbitUserListParams` and add a test.
- **M3. The deletion of the four routes is not pinned.** Re-adding a route without the guard would pass. Fix: add a test asserting the four route files do not exist, or that `app/api/admin/users` contains only `[id]/impersonate`.
- **M4. The admin-target refusal lives only in Better Auth config.** A future auth edit would silently allow impersonating admins, and no test pins `allowImpersonatingAdmins: false`. Fix: in the route, load the target's role and return 403 for an admin or for yourself, with a test. Or add a static test on `lib/auth.ts`.
- **M5. Pre-existing and out of the diff.** Ban and `purgeUser` delete sessions by `session.user_id` only. A session a banned or deleted admin opened as someone else (`impersonated_by = that admin`) survives up to 3600 s. The new "Impersonated by" column makes it visible. Fix: also delete `session` rows where `impersonated_by = userId` in the ban transaction and in `purgeUser`. I saved a memory note for this.

## Notes
- Memory saved: `~/Desktop/Projects/kanbanica/.claude/agent-memory/anthology-reviewer/project-ban-delete-keep-impersonation-sessions.md`. The folder is git-ignored here, so the note stays local unless it is added with `git add -f`.
- No background commands are running.

Files read:
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/app/actions/orbit-users.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/app/actions/orbit-users.test.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/lib/orbit/users.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/lib/orbit/user-list-params.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/app/api/admin/users/[id]/impersonate/route.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/app/(orbit)/orbit/users/[id]/page.tsx`