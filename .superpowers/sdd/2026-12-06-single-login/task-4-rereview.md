Re-review of Task 4 fix round 1 (`d36546f`): I1, I2 and M1–M5 are all ADDRESSED. I found one new Important gap that is not in the diff, and one new Minor gap. I read files only and ran no commands on the host. The guard's locking behavior is unproven by any test that touches real Postgres.

**Verdicts**

| Finding | Verdict | Basis |
|---|---|---|
| I1 guard tests | ADDRESSED | `app/actions/orbit-users.test.ts` now pins self-demote, self-ban, self-delete, a missing user, the sole-owner refusal, the `purgeUser` call with the avatar key, and `requireAdmin` rejecting (no writes). It also pins that the guard runs before the first write. The tests would fail if a guard were removed. |
| I2 last-admin rule | ADDRESSED for the Orbit actions | Details below. Two bypasses remain, listed as new findings. |
| M1 LIKE helper | ADDRESSED | `lib/orbit/users.ts` uses `likeContains`. A spy on `ilike` asserts the pattern for both columns and none for an empty `q`. |
| M2 NUL in `q` | ADDRESSED | `withoutControlCharacters` runs before trim and cap. Tests cover NUL and a 120-character string. |
| M3 deleted routes | ADDRESSED | `legacy-routes-removed.test.ts` pins the folder contents and the four missing files. |
| M4 impersonate refusals | ADDRESSED | Details below. |
| M5 impersonation sessions | ADDRESSED for Orbit ban, demote and `purgeUser` | Details below. |

**I2: the lock**
- **Same transaction:** `lib/orbit/admin-change-guard.ts` selects the live admins (`role = admin AND banned = false`) `ORDER BY id FOR UPDATE`. It is the first statement in the role and ban transactions in `app/actions/orbit-users.ts`. In `purgeUser` it is `options.beforeDelete?.(tx)` at `lib/user-deletion.ts:103`, the first line inside `db.transaction`.
- **Deadlock:** I see no cycle. Every guarded writer takes the admin rows in id order and then the target row. A target who is an admin is already locked by the same transaction. Unguarded writers touch a single row.
- **Race A vs B:** the second writer waits on the lock. When it resumes, Postgres re-checks the locked row against its new version, so a demoted or banned admin drops out of `liveAdmins`. The "your admin access ended" refusal then fires. The same re-check handles a deleted row. A stale snapshot can only make the guard refuse too much, never too little.
- **`banned` and role checks:** `banned` is `notNull`, so a NULL cannot lock an admin out. The `role === ADMIN_ROLE` test matches `lib/admin-auth.ts`.
- **Error handling:** `AdminChangeError` thrown inside a drizzle transaction rolls back and rethrows the same instance, so `refusal()` catches it. Audit and `revalidatePath` run only after a successful commit. Other errors still throw.
- **`purgeUser` callers:** `app/actions/profile.ts:212` still passes two arguments. The default `{}` makes `beforeDelete` a no-op, and the existing tests are unchanged.
- **Acceptable race:** the avatar is deleted before the locked re-check. The early guard call with `db` narrows that to a tiny window.

**M4: impersonate route** (`app/api/admin/users/[id]/impersonate/route.ts`)
- The order holds. The origin check comes first (line 30), then `getAdminSession()`, then the self check, then the target lookup. An unknown id gives 404 and an admin target gives 403.
- The response is still `{ url: "/" }` plus forwarded cookies, so no token is returned. `allowImpersonatingAdmins: false` is still set as the second layer.

**M5: session deletes**
- `session.impersonated_by` is a plain text column with no FK (`db/schema/auth.ts:44`). The condition `user_id = X OR impersonated_by = X` matches only rows X created while impersonating, plus X's own sessions.
- Normal sessions of the impersonated user have a NULL `impersonated_by`, so no other user's own sessions are touched.
- It runs in the same transaction as the ban, the role change and the purge, so self-service account deletion gets it too.

**Demotion extra:** correct. It deletes only `impersonated_by = target` rows and leaves the demoted user's own sessions. That is right because `requireAdmin` re-reads the role on every request. It is harmless when the target was not an admin. I would keep it.

**Tests fail without the changes:** yes for all but the SQL behavior of the guard. The action tests assert guard calls, call order, and the rendered `PgDialect` delete conditions with their parameters. The route tests would get a non-403 or a call to `imp` on the old code. The guard unit tests would fail without the lock call, the actor check or the last-admin check.

**New findings**

1. **Important: the Better Auth admin HTTP routes bypass everything.**
   - Where: `lib/auth.ts:227` mounts `admin()`, and `lib/auth-disabled-paths.ts` lists only emailOTP paths. `app/api/auth/[...all]/route.ts` is the catch-all.
   - Failure: a live admin session, or a stolen one, can POST to `/api/auth/admin/set-role`, `ban-user`, `unban-user`, `remove-user` and `impersonate-user` directly.
     - Role changes skip the last-admin guard.
     - `remove-user` skips `purgeUser` and the guard.
     - `ban-user` skips the `impersonated_by` cleanup, so M5 stays open on that path.
     - `impersonate-user` skips the `impersonation_started` audit row.
   - Fix: add the mutating admin paths to `DISABLED_AUTH_PATHS`. Check the exact names in the installed Better Auth version. Candidates are `/admin/set-role`, `/admin/ban-user`, `/admin/unban-user`, `/admin/remove-user`, `/admin/impersonate-user`, `/admin/revoke-user-session`, `/admin/revoke-user-sessions`, `/admin/set-user-password`, `/admin/create-user` and `/admin/update-user`. Keep `/admin/stop-impersonating`, which `components/orbit/impersonation-banner.tsx` uses. Nothing else in the app calls the admin client. Update `EXPECTED_DISABLED` in `lib/auth-disabled-paths.test.ts`, which pins the exact list.
   - Pre-existing and outside the diff, but it defeats the purpose of I2 and M5.

2. **Minor: the last admin can delete their own account.**
   - Where: `deleteAccountAction`, `app/actions/profile.ts:212`, calls `purgeUser` with no guard.
   - Failure: with one live admin, that admin self-deletes and zero admins remain.
   - Fix: pass a `beforeDelete` to `purgeUser` that locks the live admins and refuses when the user is the only one. The Orbit guard cannot be reused as is, because it refuses any actor who is not a live admin. Add a small variant, or an option on the guard.

3. **Minor: no test covers the guard's SQL.**
   - Where: `lib/orbit/admin-change-guard.test.ts`. The mock only records that `.for("update")` was called.
   - Failure: dropping `eq(user.banned, false)`, the role filter or `.orderBy(user.id)` breaks no test. The deadlock-safety claim rests on `orderBy`.
   - Fix: record the `where` and `orderBy` calls in `makeTx` and assert them, rendering the condition with `PgDialect` as the session tests do. Optionally add an opt-in `*.pg.test.ts` with two connections. It must require `DATABASE_URL`, as in my earlier note on pg gates.

**Verdict:** Approve Task 4 fix round 1. I1 and M1–M5 are done, and I2 is done for the Orbit actions. I recommend fixing the new Important finding (admin HTTP routes) before merge, and the two Minor ones in the same pass. The first is a one-file change plus its test.

Memory updated: `~/Desktop/Projects/kanbanica/.claude/agent-memory/anthology-reviewer/project-ban-delete-keep-impersonation-sessions.md`. It is git-ignored here. No background commands are running.

Skills used: none matched.

Files read:
- `~/Desktop/Projects/kanbanica/.superpowers/sdd/2026-12-06-single-login/task-4-review.md`
- `~/Desktop/Projects/kanbanica/.superpowers/sdd/2026-12-06-single-login/task-4-report.md`
- `~/Desktop/Projects/kanbanica/.superpowers/sdd/2026-12-06-single-login/review-7caa5f9..d36546f.diff`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/lib/orbit/admin-change-guard.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/lib/user-deletion.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/app/actions/orbit-users.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/app/actions/profile.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/app/api/admin/users/[id]/impersonate/route.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/app/api/admin/users/[id]/impersonate/route.test.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/lib/auth-disabled-paths.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/lib/auth-disabled-paths.test.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/lib/auth.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/lib/admin-auth.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aa0468d5cb7bd4ad9/db/schema/auth.ts`