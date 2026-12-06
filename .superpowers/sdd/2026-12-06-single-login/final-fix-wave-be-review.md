**Security review, 0.15.0 final fix wave BE (801c010)**

Verdict: approve with fixes. There are no Critical findings, but I1 and I2 should be fixed before release.

I read the diff and the tree only. Nothing was run, and `node_modules` is empty here, so I couldn't read the Better Auth source. Claims about its behavior rest on the tests and on what I know of it.

## Critical
None.

## Important

**I1. The per-account limit can be exceeded by a burst of parallel requests.**
- Location: `lib/auth.ts:413-427` (before hook), `lib/auth.ts:434-446` (after hook), `lib/sign-in-limit.ts`.
- The before hook only peeks the counter. The failure is recorded after Better Auth has already verified the password.
- Failure scenario: an attacker fires N parallel guesses for one account from many IPs, so the per-IP limit doesn't help. All N read count 0 and pass the peek, and each then runs a full password check. The limit becomes 10 plus the burst size, repeated every 15-minute window. This defeats the stated purpose, which is guessing spread over many addresses.
- No test covers concurrency. The mocked counter runs the requests one at a time.
- Fix: reserve a slot atomically in the before hook with `consumeRateLimits` (one upsert, allowed while `count <= limit`). In the after hook, refund the slot when the result is not a 401. The refund needs a small `refundRateLimit` helper, `count = GREATEST(count - 1, 0)`, in `lib/rate-limit-db.ts`. Also refund a refused attempt so the "refused costs nothing" test still holds. Add a test that fires 30 parallel wrong passwords and expects at most 10 to reach a 401.

**I2. Orbit "Set password" accepts another admin as target.**
- Location: `app/actions/orbit-users.ts:188-201`; the button is shown in `app/(orbit)/orbit/users/[id]/page.tsx:83`.
- Impersonation refuses admin targets in three places: `allowImpersonatingAdmins: false` at `lib/auth.ts:235`, the check in the impersonate route, and the page, which hides the button via `isAdminTarget`.
- Setting another admin's password is a stronger takeover than impersonation. It gives the caller durable credentials for a second admin. A stolen or hijacked admin session could therefore mint a new independent admin login that survives revocation of the first.
- Fix: select `role` in the target query and return `{ error: "Admins can't have their password set from Orbit. Demote them first, or ask them to use Profile." }` when `role === ADMIN_ROLE`. Hide the button when `isAdminTarget`. Add a test, and a docs line saying a forgotten admin password needs demote then set (audited) or the CLI.

**I3. One IP can lock out any known address indefinitely.**
- Location: `lib/sign-in-limit.ts:12-18`. The ruling accepted the window lock. It did not weigh a sustained lock.
- Cost to the attacker: 10 wrong POSTs per 15 minutes from a single IP. The per-IP limit allows exactly that, and the key is the address alone.
- What survives the lock:
  - Magic link, code sign-in and Google are untouched. The before hook acts only on `/sign-in/email`, and the test "does not touch the code or magic-link sign-in routes" proves it.
  - On an instance with no SMTP, password is the only way in. Anyone who knows the sole admin's address can keep that admin locked out, and nothing in the UI shows why.
- Fix, keeping the ruling's key:
  - Count each failure under `account+client IP` as well as the account-wide key. The IP comes from `clientIpHeaderName()`.
  - Lock one IP for an account at 10 failures. Lock the account for everyone only at a higher account-wide threshold, for example 100.
  - A single attacker then locks only themselves out. A distributed guesser is capped at 100 per window instead of unlimited.
- If you keep the single key, put the recovery SQL in the docs: `DELETE FROM rate_limit_counter WHERE key = 'sign-in-fail:' || encode(sha256(lower(trim('<email>'))::bytea), 'hex')`.

## Minor

**M1. Password change, session delete and audit are three separate steps, so a failure in between leaves no audit row.**
- Location: `app/actions/orbit-users.ts:204-226`.
- If the session delete throws after `setUserPassword` succeeded, the password is changed, old sessions stay alive, there is no audit row, and the admin sees a 500.
- Fix: write the audit row right after `setUserPassword` succeeds. Then run the session delete in a try/catch that returns `{ error: "Password set, but their sessions could not be ended. Run it again." }`. The new password is idempotent, so retrying is safe. Update the call-order test to match.

**M2. The first `void refreshWorkspace(...)` is not awaited.**
- Location: `app/actions/workspace.ts:1450`.
- Call order is right, but completion order isn't guaranteed. The broadcast reads the member rows asynchronously. With few files, the cascade (`:1469`) could run before that read finishes, and the open tabs would never hear about it.
- Fix: `await refreshWorkspace(data.workspaceId)` on the first call. `broadcastDataChanged` swallows errors, so it can't break the delete. Keep `void` on the second call.

**M3. An in-flight upload can store a file after the file sweep.**
- Location: `app/api/channel-attachments/route.ts:57-67` and `:121`.
- A request that passed the ACTIVE check just before DELETING can still be uploading, since a 25 MB upload takes seconds. The sweep finds no file (not found counts as deleted). The upload then lands, `deleteUnsentChannelUploads` removes the row, and the file is orphaned with no row.
- The Orbit force delete (`app/api/admin/workspaces/[id]/route.ts:151`) never sets DELETING, so uploads keep arriving during its sweep.
- Fix: after a successful `storage.upload`, re-read the workspace status. If it is not ACTIVE, call `deleteAttachmentFiles` and delete the row, then return 404. In the force delete route, set `status: "DELETING"` before `deleteWorkspaceFiles`, as the owner path does.

**M4. The Set password dialog has no try/finally around the action call.**
- Location: `components/orbit/user-actions.tsx:140`.
- If `setUserPasswordAction` throws (network error, or the rethrown unexpected error), `saving` stays true. The fields and Cancel stay disabled, and the typed password stays in state until the dialog is force-closed.
- Fix: wrap the call in try/catch/finally. Set the error to "Couldn't set the password. Try again." and call `setSaving(false)` in finally.

**M5. The working tree is not clean.**
- `app/actions/orbit-users.test.ts` has an uncommitted edit expecting `orbit.user_password_set`.
- The committed code at `app/actions/orbit-users.ts:220` still writes `user_password_set`, and the report documents that name.
- Make sure the code rename lands with that test change, and that the docs follow-up uses the final name.

## Checks that passed

**Set password**
- It calls `requireAdmin()` first. That does a live read of role, banned and email (`lib/admin-auth.ts`), so an impersonated session, which carries a non-admin user, is refused.
- It refuses yourself, a nonexistent user and a banned user.
- It validates on the server: 8 to 128 characters and a matching confirmation. Better Auth enforces the same bounds.
- The audit row holds only the target's email. The test asserts the password is absent from the entry.
- The dialog neither logs nor echoes the password, and clears its fields on close.
- The server-side call works while the HTTP route answers 404. This is proven on the real instance, which also confirms an account with no credential gets one, and that a non-admin and a caller with no session are refused.

**Sign-in limit**
- The key is `sha256(trim().toLowerCase())`. The email never appears in a key, a log line or the table.
- A padded address fails Better Auth's email validation (400), so it is never counted.
- Only a 401 counts. A correct password refused with 403 (unverified), and magic link, code and Google sign-in, are not affected. The fixed-window reads match `peekRateLimit` and `consumeRateLimits`.
- The 429 body carries a fixed code, a minutes count and `Retry-After`. Unknown emails count the same, so a refusal reveals nothing about accounts.
- It fails open when the counter store errors.

**Owner workspace delete**
- Refresh and audit run in the right order: the first refresh is called after DELETING is set and before the cascade, and the audit is written after the files and before the delete. The tests assert both orders.
- It is refused while impersonating, using the same `session.session.impersonatedBy` check as `app/actions/profile.ts`.
- `deleteUnsentChannelUploads` deletes only rows with no message and the escaped `channels/<ws>/` prefix. It is called in both delete paths, and on a failed file step it is skipped.
- The upload route returns 404 for a non-ACTIVE workspace, after the 403 membership check, so there is no existence oracle.
- Unescaped LIKE in `deleteWorkspaceFiles` is harmless: the workspace id is a UUID.

**Admin list params**
- `app/api/admin` has exactly three routes with page or search: workspaces, tickets and audit-log. All three use `parseAdminListParams`.
- Page must be 1 to 7 digits and at most 1,000,000, otherwise it falls back to 1. Search has control characters removed, is trimmed and capped at 100. All three use `likeContains`. There is no size parameter, so page size stays fixed at 50.

**FOR NO KEY UPDATE**
- It is still correct for the last-admin race. It conflicts with itself, with the role and ban UPDATE and with a user DELETE, and it does not conflict with the FOR KEY SHARE that a session insert takes.
- Under READ COMMITTED, the waiting transaction re-evaluates the live-admin WHERE after the winner commits, so it is refused.
- The pg test covers the two-way demote race, the last-admin double demote, and a non-blocked session insert. It is gated on the flag plus an explicit `DATABASE_URL`, and refuses to run if the database holds another live admin. The CI step has the skipped/failed/pending guard.

**Tests**
- The new tests fail without the change. Set password, the sign-in limit, the delete ordering and impersonation guard, the upload 404 and the pg tests each target code that didn't exist before.
- The gaps are concurrency (I1) and the in-flight upload race (M3).

Files: `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-aba730952a813588a/{app/actions/orbit-users.ts, app/actions/workspace.ts, lib/auth.ts, lib/sign-in-limit.ts, lib/rate-limit-db.ts, app/api/channel-attachments/route.ts, components/orbit/user-actions.tsx}`

## Worth remembering
I saved a project note: `.claude/agent-memory/anthology-reviewer/project-sign-in-limit-and-orbit-reset-design.md`. The folder is git-ignored here, so use `git add -f` to commit it. No background commands remain.

Skills used: none matched.