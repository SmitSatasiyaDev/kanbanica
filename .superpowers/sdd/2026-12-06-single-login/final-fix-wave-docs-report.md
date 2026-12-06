# 0.15.0 final fix wave: Docs part, first pass

Branch `wt-15-fw-docs`, from `origin/feat/single-login` at 2e5b334. Edited only `CLAUDE.md`, `DEPLOYMENT.md`, `docs/authentication.md`, `docs/trash.md` and two files in `docs/bugs/`. Every claim was checked against the code at 2e5b334.

This is the first pass. The follow-up (set password, per-account sign-in limit, audit on owner delete, upload refusal while `DELETING`, the BE bug-pair facts) is not written yet. See "Waiting for the follow-up".

## Part C items against 2e5b334

| Item | State at 2e5b334 | Action |
|---|---|---|
| C-I1 sweep names, upload order, 20 cap, link transaction | Already fixed by the docs follow-up (`sweepChannelAttachments`, `lib/channel-attachment-sweep.ts`, row first) | None |
| C-I1 `deleteChannel`, `deleteChannelMessage`, `deleteWorkspaceFiles` in CLAUDE.md and trash.md; stale "(pre-existing)" line | Already fixed | None |
| C-I1 force-delete solution doc names `deleteWorkspaceFiles` and its files | Already fixed (`lib/workspace-storage.ts` and its test are listed) | None |
| C-I2 DEPLOYMENT migration text and log line | Already fixed (two statements, `[trash-auto-purge] channel attachments`, deleted-message files) | None |
| C-I2 channel solution doc "also deletes `pending` rows" | Already fixed | None |
| C-I3 `docs/authentication.md` § 9 admin routes, § 7 last-admin step, DEPLOYMENT bullet | § 9 and the DEPLOYMENT bullet already fixed. § 7 still called the sign-in check "checked last" and put the last-admin check in a loose paragraph | Made it a numbered 5th check, with the `beforeDelete` hook named |
| C-I3 CLAUDE.md "only `deleteUserAction` uses `beforeDelete`" | Still wrong | Fixed: both `deleteUserAction` and `deleteAccountAction` |
| C-I4 six missing bug pairs | All six exist (deleted-message files, channel delete, owner workspace delete, Better Auth admin routes, file card, user ticket API leak). Also present: admin support routes, open ticket limit, last-admin self-delete | None. Read each against the code |
| C-I5 CHANGELOG lines | Follow-up list still overclaims `?next=` and lists "Channel attachments work" under Added and Fixed | Corrected list below |
| C-M1 "Magic link is always available" | Still in CLAUDE.md (line 118) and DEPLOYMENT § 3 table | Fixed both |
| C-M2 "other lists are client components" | Still in `docs/authentication.md` § 8 | Fixed: Overview, Analytics and the Users pages read on the server (`lib/orbit/users.ts` added); Workspaces, Tickets, Help center and Audit log are client components |
| C-M3 login-form summary | Missing | Added a four-situation table under "The login form", checked against `loginFormLayout` and `getAuthMethods()` |
| C-M4 solution docs omit test files | Still missing | Ticket sequence pair now lists `lib/support/tickets.pg.test.ts` and its CI step. Help article pair now lists `help-article-input.ts` and `read-json-object.ts` |
| C-M5 `README.md:112` "Admin panel" | Still says "Admin panel" | **Not changed: README is outside my file list.** See "For the lead" |

## Other changes

- Stuck `DELETING` (task-5 review 3, Minor 3), in `docs/trash.md`, CLAUDE.md "Trash" and DEPLOYMENT § 8:
  - The owner can retry only while the dialog stays open (the dialog does stay open on error: `components/workspace/security-settings.tsx`).
  - After a reload the workspace is hidden (`app/(app)/[workspaceId]/layout.tsx` needs ACTIVE), so only the Orbit force delete finishes it. The Orbit workspaces list shows the status.
  - The delete is one server action with files in batches of 50, so a very large workspace can hit the request time limit and end the same way. Already-deleted files count as done on the retry.
  - No job finishes a `DELETING` workspace.
- CLAUDE.md "One admin panel: Orbit" now says the panel is called "Admin Console" in the app sidebar and the Orbit rail (`orbit-sidebar.tsx`, `workspace-shell.tsx`, `app-shell.tsx`).

## Verification

- `docker run --rm -v "$PWD":/w -w /w node:26-bookworm-slim node scripts/sync-readme.mjs --check`: "README's image-tag block is already in sync with package.json."
- `grep -rnE "unsent-channel|sweepUnsent|no-op delete|unsent channel uploads|always on" CLAUDE.md DEPLOYMENT.md docs`: only two hits, both about the password field being always on `/login`. Both are correct.
- Read against code: `lib/login-form-layout.ts`, `lib/auth-config.ts`, `app/actions/profile.ts` (`deleteAccountAction`), `lib/orbit/admin-change-guard.ts`, `app/actions/workspace.ts` (`deleteWorkspace`), `components/workspace/security-settings.tsx`, the workspace layout, `app/api/admin/workspaces/route.ts`, `lib/authz.ts`, `lib/support/*`, `db/migrations/0048_channel_attachment_pending.sql`, the CI workflow step for `tickets.pg.test.ts`.
- Not run: the test suite and typecheck (docs only).

## Waiting for the follow-up

These docs mention behavior the BE part is changing, so I did not touch them yet. Each will need a re-read after the BE lands:

- `FOR UPDATE` in the admin guard (CLAUDE.md "One admin panel", `docs/authentication.md` § 8 "Keeping an admin", `lib/orbit/admin-change-guard.ts` comments) becomes `FOR NO KEY UPDATE` if M4 lands.
- `docs/authentication.md` § 9 rate-limit table and the audit-log list (add `user_password_set`), and § 8 (Orbit "Set password", server-side `auth.api.setUserPassword` with the HTTP route disabled).
- `deleteWorkspace` description in CLAUDE.md "Trash", `docs/trash.md`, DEPLOYMENT § 8 and the two workspace-delete bug pairs: refresh before the cascade, audit `workspace_deleted`, refusal while impersonating, unsent-row cleanup by key prefix.
- Channel upload route: refusal for a non-ACTIVE workspace, and the ambiguous-failure cleanup (CLAUDE.md "File Uploads", the channel upload solution doc).
- Admin list routes: page and size validation, search sanitizing (`docs/authentication.md` § 8 route table).
- Bug pairs for the pre-existing bugs the BE fixes (admin list `?page=abc` 500, anything else the BE report names).
- CHANGELOG: add lines for the per-account sign-in limit and Orbit "Set password" once confirmed.

## For the lead

- `README.md:112` should read: `- **Admin Console (Orbit)** — users, workspaces, support tickets, help center, analytics, audit log and integration settings`. I left it because README is outside this part's files.
- The BE report should confirm whether M4 (`FOR NO KEY UPDATE`) landed, because three docs name the lock.

## CHANGELOG lines for the lead

Replaces the list in `task-8-report.md` "CHANGELOG lines for the lead (replaces the list above)". Only changes since 0.14.0. The return-path normalization bug never shipped, so it has no line. This is the list at 2e5b334; the follow-up adds the set-password and per-account sign-in limit lines.

### Added
- Orbit is now the only admin panel. It has an Overview with live counts and recent activity, a searchable Users list with a page per user (workspaces, sessions, ban, role, delete, impersonation), Workspaces with force delete, Support (Tickets and Help center), Analytics and an Audit log. They replace the old `/admin` pages, and nothing the old pages did is gone.
- Email and password sign-in is on `/login` for everyone. "Email me a magic link instead" is the secondary button when SMTP is configured or the app is not in production. "Forgot password?" shows whenever SMTP is configured. In production without SMTP the form says to ask an admin.
- A signed-out visit to an Orbit page returns you to that page after sign-in. An admin lands on it; anyone else lands in the normal place.
- Orbit keeps the last live admin. Demoting, banning or deleting the only active admin is refused, even when two admins act at the same moment. The only active admin also can't delete their own account from the Profile page.

### Changed
- The `/admin` panel is gone. Every `/admin/*` URL redirects (307) to its Orbit page, and `/admin/login` redirects to `/login`.
- The link to Orbit is called "Admin Console" everywhere, and shows on small screens.
- The sign-up switch in Orbit → Settings → Authentication is now called "Open sign-up". It controls only who can create an account. The login form no longer changes with it.
- `/forgot-password` and `/reset-password` follow SMTP only (they used to need Open sign-up as well). A reset also lets a magic-link or Google user add a password.
- Impersonation starts from Orbit → Users → a user, and "Exit impersonation" returns to that user's page. Admins and your own account can't be impersonated, and the route says so with a 403.
- Better Auth's own admin endpoints under `/api/auth/admin/` now answer 404, except exit-impersonation and the permission check. Orbit does these jobs with the last-admin check, session cleanup and audit log.
- Workspace force delete needs the workspace name in the request, deletes the stored files first (task files including the trash, channel files, agent pictures), and answers 502 and keeps the workspace if a file can't be deleted.
- A workspace owner's "Delete forever" now deletes the workspace and its files for good. Before, it only hid the workspace and kept every row and file. If a file can't be deleted, the workspace stays closed: the owner can try again while the dialog is open, or an admin can finish it in Orbit.
- Deleting a channel deletes its files first. Deleting a channel message deletes its files and they are no longer readable at once; a file that can't be deleted is retried by the daily `trash.auto-purge` job.
- Migration `0048` makes `channel_message_attachment.message_id` nullable. A file attached in a channel waits as an unsent upload until the message is sent. A person can have 20 unsent channel uploads at a time, and the daily `trash.auto-purge` job deletes uploads that were never sent after 24 hours.
- Help articles and support tickets check their input: malformed requests now answer 400, and a duplicate help article slug answers 409.

### Removed
- `GET /api/admin/dashboard`, `GET /api/admin/analytics/feature-usage`, `GET /api/admin/users`, `GET` and `DELETE /api/admin/users/[id]`, and `POST /api/admin/users/[id]/ban` and `/unban`. Orbit pages read the data on the server.
- The "Recent Email Outbox" card on `/dashboard`.

### Fixed
- A password set on the Profile page could not be used on `/login`, and a first admin on an instance without SMTP could not sign in there at all.
- `/complete-profile?next=/\evil.com` could redirect to another site.
- `/dashboard` showed every signed-in user the subjects of the instance's five newest emails.
- Force deleting a workspace left its task attachments, inline images and channel files in storage, and put the unescaped workspace name into the notice email.
- Attaching a file in a channel always failed with a 500 and left the file in storage.
- Deleting a channel left its files in storage, and deleting a channel message left its files downloadable.
- The first support ticket on a new install failed with a 500, and two people filing tickets at the same moment could skip or burn a ticket number or pass the open-ticket limit.
- A person's own support ticket page showed them the id of the admin who handled it.
- The Publish switch did nothing when creating a help article.
- `%` and `_` in the Orbit audit log search matched as wildcards.
- Banning, demoting or deleting an admin left the sessions they had opened as other users alive for up to an hour.
- Two admins demoting or banning each other at once could leave the instance with no admin.
- Any admin session could call Better Auth's admin endpoints and skip Orbit's rules, and `list-user-sessions` returned live session tokens.
- In a channel, a long file name pushed the download icon off the screen, and file cards lagged behind the theme when you switched between light and dark.

### Upgrade notes
- Back up first. Migration `0048` runs automatically and is a quick `DROP NOT NULL` with a 5-second lock timeout. See DEPLOYMENT.md § 8, "Upgrading to 0.15.0".
- A workspace an owner deleted before this release stays `DELETING` with its rows. Finish it with the force delete in Orbit → Workspaces.
- Reverse-proxy rules that special-cased `/admin` can be removed. Scripts that called `/api/auth/admin/*` or the removed `/api/admin/users` routes get 404.

What changed against the earlier list:
- The `?next=` line no longer claims that every login-gated page returns you to where you were. Only Orbit does (`proxy.ts`); `requireSession()` still sends to bare `/login` (`lib/authz.ts:14`).
- The migration is a `DROP NOT NULL` with no delete (already corrected in the earlier list; kept).
- "Channel attachments work" is no longer under Added. It is a fix, and the 20-upload cap and the 24-hour job sit under Changed.
- Added the "Admin Console" rename, the only-admin self-delete refusal, and the deleted-message and channel file fixes (these were in the earlier list too).
- The ticket line says "the id of the admin who handled it" (the route returned `assignedTo` and message `authorId`).

## Open questions

None.

## Worth remembering

- Project map: no change from this part (docs only).

## Skills used

None matched beyond the startup knowledge files (caveman, documentation, humanizer). I ran the humanizer pass on every sentence I added: no dashes, contrasts or closers remain.

## Follow-up 2

Done on `wt-15-fw-docs` after fast-forwarding to `origin/feat/single-login` (f187105: BE and UI merged). Read: the BE report with "Fix round 1", the BE security review, the UI report and the last rulings in `progress.md`. Every claim below was checked against the merged code.

### What changed

1. **Orbit Set password** (`docs/authentication.md` § 8 new paragraph, § 5 sessions table row, § 9 audit list and "Better Auth admin routes" paragraph, login form table note, CLAUDE.md Auth bullet, DEPLOYMENT § 3 and § 8). Refuses yourself, a missing user, banned users and admin targets; 8 to 128 characters and a matching confirmation checked on the server; server-side `auth.api.setUserPassword` with the admin's headers, which works while the HTTP route answers 404; audit `orbit.user_password_set` written right after the password changes, without the password; then every session of the user ends (a failure there answers "Password set, but their sessions could not be ended. Run it again."). A forgotten admin password: another admin demotes, sets, promotes (each audited), or `pnpm create:admin`; the only admin can't be demoted, so the CLI. The login note "Ask your admin to reset it" now points at this (login table, DEPLOYMENT).
2. **Per-account sign-in limit** (`docs/authentication.md` § 9 new "Failed password sign-ins, per account" with the SQL, § 10 error code row, CLAUDE.md Auth bullet, DEPLOYMENT § 3 paragraph, § 8 bullet and a § 10 troubleshooting row). `/sign-in/email` only. 10 per account and client address plus 100 per account across all addresses, per 15 minutes. Keys hashed. 429 `TOO_MANY_SIGN_IN_ATTEMPTS` with `Retry-After`. Both recovery statements are in § 9. I ran both statements' hash expressions on a Postgres 16 container against the same inputs through Node's `createHash` (`sha256` of the trimmed, lower-cased email, and of the email, a newline and the address): the hex matched, including for a padded mixed-case email. The container is removed. One caveat the BE report did not state and the docs now do: without `server.mjs` every client address reads as `unknown`, so the first limit counts the whole account.
3. **Owner workspace delete and the upload route** (CLAUDE.md "Trash" and "File Uploads", `docs/trash.md`, DEPLOYMENT § 8, and the owner delete, force delete and channel upload solution docs). Audit `workspace_deleted` (after the files, before the row delete, none on a failure); refused while impersonating; awaited refresh while the member rows exist, then a second one for the caches; `deleteUnsentChannelUploads` in both delete paths; upload route 404 for a non-ACTIVE workspace before and after the upload (the file and row are taken back, file first); ambiguous upload failure deletes the file first and the row only when the file is gone; force delete sets `DELETING` first and stays `DELETING` and hidden on a 502, and running it again finishes it.
4. **Admin list routes bug pair** (new `2026-12-06-bug-` and `-solution-admin-list-routes-fail-on-bad-input.md`). Symptom, cause and fix are from the BE report and confirmed against `git show v0.14.0:app/api/admin/{workspaces,tickets,audit-log}/route.ts` (`Math.max(1, NaN)` is `NaN`, so `OFFSET NaN`). `docs/authentication.md` § 8 also describes `parseAdminListParams`.
5. **`FOR NO KEY UPDATE`** replaces `FOR UPDATE` in CLAUDE.md, `docs/authentication.md` § 8 and the last-admin solution doc. That doc also lists the new `lib/orbit/admin-change-guard.pg.test.ts` and why the weaker lock matters (a sign-in's session insert takes a key-share lock).
6. **Rate-limit counter order** in CLAUDE.md (the sign-in limit bullet) and `docs/mcp.md` § on `rate_limit_counter`, the one other place `lib/rate-limit-db.ts` is described: `consumeRateLimits` sorts by key, `refundRateLimit` updates one counter at a time in key order.
7. **README.md line 112** now reads `- **Admin Console (Orbit)** — users, workspaces, support tickets, help center, analytics, audit log, and integration settings`. Nothing else in README changed; the generated block is untouched and `scripts/sync-readme.mjs --check` still reports it in sync.

### Verification

- `docker run --rm -v "$PWD":/w -w /w node:26-bookworm-slim node scripts/sync-readme.mjs --check`: "README's image-tag block is already in sync with package.json."
- Recovery SQL checked against Node's `createHash` on `postgres:16` (see item 2).
- Read against code: `lib/sign-in-limit.ts`, `lib/rate-limit-db.ts`, the hooks in `lib/auth.ts`, `app/actions/orbit-users.ts`, the user detail page, `app/actions/workspace.ts` (`deleteWorkspace`), `app/api/channel-attachments/route.ts`, `app/api/admin/workspaces/[id]/route.ts`, `lib/workspace-storage.ts`, `lib/admin-list-params.ts`, `lib/orbit/admin-change-guard.ts`, `lib/auth-errors.ts`, `.github/workflows/ci.yml` (the three new pg steps).
- Not run: the test suite and typecheck (docs only).

### Notes for the lead

- No bug pair for the sign-in limit, Set password or the lock change: the BE report says they were introduced and fixed inside this branch.
- Project-map lines from the BE and UI reports (for you to apply): `lib/sign-in-limit.ts` (two per-account buckets for failed password sign-ins, reserve before the check and give back unless the result is a 401, used by the hooks in `lib/auth.ts`, DB-backed through `lib/rate-limit-db.ts`); `lib/admin-list-params.ts` (page and search parser for the `app/api/admin` list routes); `deleteUnsentChannelUploads` next to `deleteWorkspaceFiles` in `lib/workspace-storage.ts`; `components/orbit/orbit-back-link.tsx`, `orbit-link-focus.ts` and `workspaces/workspace-url.ts`; `test/authz-mock.ts` records each select's `where` in `dbState.selectLog`.

## CHANGELOG lines for the lead (final, replaces the list above)

Only changes since 0.14.0. The return-path normalization bug never shipped, so it has no line.

### Added
- Orbit is now the only admin panel. It has an Overview with live counts and recent activity, a searchable Users list with a page per user (workspaces, sessions, ban, role, set password, delete, impersonation), Workspaces with force delete, Support (Tickets and Help center), Analytics and an Audit log. They replace the old `/admin` pages, and nothing the old pages did is gone.
- Orbit → Users → a user has "Set password" for people who lost theirs on an instance with no email. It signs the user out everywhere and is written to the audit log. It refuses your own account, banned users and admins (demote an admin first, or use `pnpm create:admin`).
- Email and password sign-in is on `/login` for everyone. "Email me a magic link instead" is the secondary button when SMTP is configured or the app is not in production. "Forgot password?" shows whenever SMTP is configured. In production without SMTP the form says to ask an admin.
- Failed password sign-ins are limited per account: 10 failures per account and client address, and 100 per account across all addresses, in each 15-minute window. Then `/sign-in/email` answers 429 with a wait time. Magic link, the sign-in code and Google are not affected. If someone is locked out, an admin can clear the counters (SQL in `docs/authentication.md` § 9).
- A signed-out visit to an Orbit page returns you to that page after sign-in. An admin lands on it; anyone else lands in the normal place.
- Orbit keeps the last live admin. Demoting, banning or deleting the only active admin is refused, even when two admins act at the same moment. The only active admin also can't delete their own account from the Profile page.

### Changed
- The `/admin` panel is gone. Every `/admin/*` URL redirects (307) to its Orbit page, and `/admin/login` redirects to `/login`.
- The link to Orbit is called "Admin Console" everywhere, and shows on small screens.
- The sign-up switch in Orbit → Settings → Authentication is now called "Open sign-up". It controls only who can create an account. The login form no longer changes with it.
- `/forgot-password` and `/reset-password` follow SMTP only (they used to need Open sign-up as well). A reset also lets a magic-link or Google user add a password.
- Impersonation starts from Orbit → Users → a user, and "Exit impersonation" returns to that user's page. Admins and your own account can't be impersonated, and the route says so with a 403.
- Better Auth's own admin endpoints under `/api/auth/admin/` now answer 404, except exit-impersonation and the permission check. Orbit does these jobs with the last-admin check, session cleanup and audit log.
- Workspace force delete needs the workspace name in the request. It hides the workspace first, deletes the stored files (task files including the trash, channel files, unsent uploads, agent pictures) and answers 502 if a file can't be deleted. The workspace then stays hidden, and running the delete again finishes it.
- A workspace owner's "Delete forever" now deletes the workspace and its files for good, and it is written to the audit log. Before, it only hid the workspace and kept every row and file. It is refused while an admin impersonates the owner, and members' open tabs update at once. If a file can't be deleted, the workspace stays closed: the owner can try again while the dialog is open, or an admin can finish it in Orbit.
- Deleting a channel deletes its files first. Deleting a channel message deletes its files and they are no longer readable at once; a file that can't be deleted is retried by the daily `trash.auto-purge` job.
- Migration `0048` makes `channel_message_attachment.message_id` nullable. A file attached in a channel waits as an unsent upload until the message is sent. A person can have 20 unsent channel uploads at a time, and the daily `trash.auto-purge` job deletes uploads that were never sent after 24 hours. Uploading to a workspace that is being deleted is refused.
- Help articles and support tickets check their input: malformed requests now answer 400, and a duplicate help article slug answers 409.

### Removed
- `GET /api/admin/dashboard`, `GET /api/admin/analytics/feature-usage`, `GET /api/admin/users`, `GET` and `DELETE /api/admin/users/[id]`, and `POST /api/admin/users/[id]/ban` and `/unban`. Orbit pages read the data on the server.
- The "Recent Email Outbox" card on `/dashboard`.

### Fixed
- A password set on the Profile page could not be used on `/login`, and a first admin on an instance without SMTP could not sign in there at all.
- `/complete-profile?next=/\evil.com` could redirect to another site.
- `/dashboard` showed every signed-in user the subjects of the instance's five newest emails.
- Force deleting a workspace left its task attachments, inline images and channel files in storage, and put the unescaped workspace name into the notice email.
- Attaching a file in a channel always failed with a 500 and left the file in storage.
- Deleting a channel left its files in storage, and deleting a channel message left its files downloadable.
- The first support ticket on a new install failed with a 500, and two people filing tickets at the same moment could skip or burn a ticket number or pass the open-ticket limit.
- A person's own support ticket page showed them the id of the admin who handled it.
- The Publish switch did nothing when creating a help article.
- `%` and `_` in the Orbit audit log search matched as wildcards.
- The Orbit workspaces, tickets and audit log lists answered 500 for a page that wasn't a number or a search with a NUL byte in it, and `%` and `_` in the workspaces and tickets search matched as wildcards.
- Banning, demoting or deleting an admin left the sessions they had opened as other users alive for up to an hour.
- Two admins demoting or banning each other at once could leave the instance with no admin.
- Any admin session could call Better Auth's admin endpoints and skip Orbit's rules, and `list-user-sessions` returned live session tokens.
- In a channel, a long file name pushed the download icon off the screen, and file cards lagged behind the theme when you switched between light and dark.

### Upgrade notes
- Back up first. Migration `0048` runs automatically and is a quick `DROP NOT NULL` with a 5-second lock timeout. See DEPLOYMENT.md § 8, "Upgrading to 0.15.0".
- A workspace an owner deleted before this release stays `DELETING` with its rows. Finish it with the force delete in Orbit → Workspaces.
- Reverse-proxy rules that special-cased `/admin` can be removed. Scripts that called `/api/auth/admin/*` or the removed `/api/admin/users` routes get 404.
- Password sign-in now has the per-account limit above. Behind a proxy that doesn't pass the client address, every visitor counts as one address, so the 10-failure limit then applies to the account as a whole.

What changed against the list above: added Set password, the sign-in limit (with an upgrade note), the owner delete audit and impersonation refusal, the force delete order, the upload refusal, and the admin list routes fix. The lock change (`FOR NO KEY UPDATE`) has no line because it was introduced and fixed inside this branch.
