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
