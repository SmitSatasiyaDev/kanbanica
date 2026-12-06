# Task 8 report: docs, CLAUDE.md, bug pairs, DEPLOYMENT

Branch `wt-15-task8`. Started from `origin/feat/single-login` (c7e2d6b), then merged it forward to 6d9f232 (Tasks 3 and 7 landed while I worked; no conflicts). Docs only, no code changed.

## What I read the code from

| Task | Source | State when I read it |
|---|---|---|
| 1, 2, 6 | merged on the feature branch | final |
| 3 | merged (85c8a25, fix round 1) | final |
| 7 | merged (fix round 1: sequence upsert, publish on create, header clamp) | final |
| 4 | `wt-15-task4` d36546f, merged with the feature branch at f602a51 | final fix round |
| 5 | `wt-15-task5` ff43a20 (round 3: migration 0048) and the 0c7b423 merge | final fix round |

Re-read the Task 4 and Task 5 tips before you merge them: if either moves again, the lines listed under "Depends on an unmerged branch" need a second look.

## Files changed

- `CLAUDE.md`: project structure (Orbit only, `proxy.ts` added, `app/admin` line gone); Auth first bullet replaced, "Return path" bullet added, "Legacy admin impersonation" replaced by "One admin panel: Orbit"; Trash (force delete, unsent channel sweep); File Uploads (channel uploads); Account Deletion (`impersonated_by`, `beforeDelete`).
- `docs/authentication.md`: section 1 table and new "The login form" and "Return path (`next`)" subsections; password reset follows SMTP and can add a password; section 2 switch label; section 3 setup redirect lists; section 5 sessions table (legacy ban row gone, demotion row, `liveAdminRow`); section 6 `/post-auth` (now 7 steps: `next` is step 6); section 7; section 8 rewritten as "Orbit" (access table, last-admin guard, legacy URL table, `/api/admin/**` table, impersonation); section 9 "Open redirects"; section 10 `BANNED_USER`; section 11 `APP_URL` and the last paragraph.
- `docs/mcp.md`: line 81 as the brief says. I also fixed line 71, which said `toggleUserBanAction` "does not delete sessions" (it does, in one transaction).
- `docs/integrations.md`: the "Open sign-up" label, the audit label `auth (open sign-up off)`, forgot-password follows SMTP only, the form always shows the password field.
- `docs/trash.md`, `docs/agents.md`: workspace force delete now deletes files first and answers 502.
- `DEPLOYMENT.md`: section 3 table and password-rules paragraph; section 5 (sign in at `/login`, `/admin/login` removed from the setup-redirect list and the CLI row); new "Upgrading to 0.15.0 (migration 0048, channel uploads)".
- `docs/bugs/`: 11 pairs, 22 files (list below).

## Bug pairs (all `2026-12-06-bug-<title>.md` and `-solution-<title>.md`)

1. `password-set-on-profile-not-usable-on-login` (the brief's title; the lead notes call it `password-set-on-profile-but-no-login-field`).
2. `complete-profile-next-allows-backslash-redirect`.
3. `return-path-normalization-open-redirect`. The bug file says it was found in review before release, because `/..//evil.com` normalizing to `//evil.com` only existed in the new `parseSafePath`, never on `main`. Keep it out of the CHANGELOG.
4. `dashboard-shows-instance-email-subjects`.
5. `workspace-force-delete-leaves-files-and-unescaped-name` (also covers the server-side name confirm and the 502).
6. `channel-attachment-upload-fails-on-foreign-key` (Task 5 round 3).
7. `support-ticket-sequence-missing-row`.
8. `help-article-publish-ignored-on-create`.
9. `audit-log-search-wildcards`.
10. `ban-and-delete-keep-impersonation-sessions` (title shortened from the Task 4 suggestion; it covers demotion too).
11. `last-admin-demotion-race`.

I checked that each bug exists on `main` (the force delete route, `tickets.ts`, the legacy help create, the audit route, `purgeUser`, the channel route and schema, the dashboard page, `safeNextPath`). Only pair 3 is unreleased.

## Verification

- `docker run --rm -v "$PWD":/w -w /w node:26-bookworm-slim node scripts/sync-readme.mjs --check` (the whole of `pnpm docs:check`): "README's image-tag block is already in sync with package.json."
- `grep -rn "admin/login" docs CLAUDE.md DEPLOYMENT.md README.md` outside `docs/bugs/2026-12-06-*`: only the block-list line, the redirect tables, the setup-redirect sentence and the CLAUDE.md redirect mention.
- Claims checked against code: `lib/return-path.ts`, `proxy.ts`, `next.config.mjs`, `app/post-auth/page.tsx`, `lib/admin-auth.ts`, `lib/authz.ts`, `lib/login-form-layout.ts`, `app/(auth)` pages, `components/orbit/orbit-nav.ts`, the impersonation banner, `app/api/admin/**` routes, `app/actions/orbit-users.ts`, `lib/orbit/admin-change-guard.ts`, `lib/user-deletion.ts`, the force delete route, the channel upload route and sweep, `lib/support/tickets.ts`, the help create route.
- Better Auth 1.7.29 source, read in a throwaway container (no mounts, removed): `resetCredentialPassword` creates a credential account when none exists, and the request-reset endpoint answers "If this email exists in our system..." for any address. That backs the "reset can add a password" paragraph.
- Not run: the full test suite and typecheck (docs only).

## Depends on an unmerged branch (re-check at merge)

- Task 4 (`wt-15-task4`): the impersonate route refusals (403 self, 403 admin target, 404 unknown) and `assertAdminChangeAllowed`, in `docs/authentication.md` sections 5 and 8, CLAUDE.md, and bug pairs 10 and 11. The `/api/admin/users` removals in the `/api/admin/**` table and in the DEPLOYMENT "Removed admin API routes" bullet.
- Task 5 (`wt-15-task5`): the force delete route (name confirm, 502, batches of 50), migration 0048, the unsent-upload sweep. In CLAUDE.md Trash and File Uploads, `docs/trash.md`, `docs/agents.md`, DEPLOYMENT and bug pairs 5 and 6.

## Deviations and decisions for you

1. **No migration is no longer true.** Task 5 round 3 adds migration `0048_channel_attachment_pending` (lead ruling, per that report). The DEPLOYMENT heading is "Upgrading to 0.15.0 (migration 0048, channel uploads)", not the brief's "(no migration)". Plan Ruling 1 and the Task 9 check "`git diff --stat main -- db/` is empty" are now wrong. If 0048 does not merge, change the heading back and delete the 0048 bullets and the channel pair.
2. `/post-auth` doc has 7 steps, because the doc already listed the pending join as its own step. The new `next` step is 6, not the brief's 5.
3. CLAUDE.md Return path bullet says "`/orbit` requests with no session cookie" where the brief says "signed-out", because the proxy checks the cookie only. I added that with `APP_URL` unset in development the redirect goes to `http://localhost:3000` (lead notes).
4. I used the brief's bug title for pair 1, not the lead notes' shorter name.
5. The Better Auth reset claim is in the docs as fact because I read the source for the pinned version (1.7.29).

## CHANGELOG lines for the lead

Only changes since 0.14.0. The return-path normalization bug (pair 3) never shipped, so it has no line.

### Added
- Orbit has a Support section (Tickets and Help center), an Overview with live counts, Analytics, an Audit log, a searchable Users list with a user page (sessions, workspaces, impersonation), and Workspaces. All of them replace the old `/admin` pages.
- Sign-in with email and password is on `/login` for everyone. "Email me a magic link instead" is the secondary button when SMTP is configured or the app is not in production. "Forgot password?" shows whenever SMTP is configured, and without SMTP in production the form tells people to ask an admin.
- After sign-in, a page that needs a login brings you back to where you were (`?next=`). An admin who opens an Orbit link while signed out lands on it after signing in.
- Orbit keeps the last live admin: demoting, banning or deleting the only active admin is refused, even when two admins act at the same moment.

### Changed
- The `/admin` panel is gone. Every `/admin/*` URL redirects (307) to its Orbit page, and `/admin/login` redirects to `/login`.
- The sign-up switch in Orbit → Settings → Authentication is now called "Open sign-up". It controls only who can create an account. The login form no longer changes with it.
- `/forgot-password` and `/reset-password` follow SMTP only (they used to need Open sign-up as well). A reset also lets a magic-link or Google user add a password.
- Impersonation starts from Orbit → Users → a user, and "Exit impersonation" returns to that user's page. Admins and your own account can't be impersonated, and the route says so with a 403.
- Migration `0048` makes `channel_message_attachment.message_id` nullable. The daily `trash.auto-purge` job also deletes channel uploads that were never sent after 24 hours.
- Workspace force delete needs the workspace name in the request, deletes the stored files first, and answers 502 and keeps the workspace if a file can't be deleted.

### Removed
- `GET /api/admin/dashboard`, `GET /api/admin/analytics/feature-usage`, `GET /api/admin/users`, `GET` and `DELETE /api/admin/users/[id]`, and `POST /api/admin/users/[id]/ban` and `/unban`. Orbit pages read the data on the server.
- The "Recent Email Outbox" card on `/dashboard`.

### Fixed
- A password set on the Profile page could not be used on `/login`, and a first admin on an instance without SMTP could not sign in there at all.
- `/complete-profile?next=/\evil.com` could redirect to another site.
- `/dashboard` showed every signed-in user the subjects of the instance's five newest emails.
- Force deleting a workspace left its task attachments, inline images and channel files in storage, and put the unescaped workspace name into the notice email.
- Attaching a file in a channel failed with a 500 and left the file in storage.
- The first support ticket on a new install failed with a 500.
- The Publish switch did nothing when creating a help article.
- `%` and `_` in the Orbit audit log search matched as wildcards.
- Banning, demoting or deleting an admin left the sessions they had opened as other users alive for up to an hour.
- Two admins demoting or banning each other at once could leave the instance with no admin.

### Upgrade notes
- Back up first. Migration `0048` is a quick `DROP NOT NULL` plus a no-op delete, with a 5-second lock timeout. See DEPLOYMENT.md § 8, "Upgrading to 0.15.0".
- Reverse-proxy rules that special-cased `/admin` can be removed.

## Open questions

- None blocking. Question 1 under "Deviations" (the migration) is the one to confirm.

## Worth remembering (project map lines)

- `proxy.ts` (root): Next 16 middleware, matcher `/orbit` and `/orbit/:path*`; sends requests with no session cookie to `/login?next=…`. `lib/return-path.ts` holds the return-path rules; `/post-auth` is the only place that follows `next`.
- `lib/orbit/` (reads for Orbit pages) and `lib/orbit/admin-change-guard.ts` (last-admin check, used by `app/actions/orbit-users.ts` and `purgeUser`'s `beforeDelete`).
- `components/orbit/orbit-sidebar.tsx` fed by `orbit-nav.ts`; `components/orbit/support/` holds the tickets and help center pages' client components.
- `lib/like.ts` is the shared LIKE escape (`escapeLike`, `likeContains`); five older private copies remain.
- `lib/unsent-channel-attachments.ts` sweeps channel uploads never sent after 24 h, called from the `trash.auto-purge` handler.
- `app/admin/` and `components/admin/` are deleted.

## Skills used

None matched beyond the startup knowledge files (caveman, documentation, humanizer).

## Follow-up

Done on `wt-15-task8` after merging `origin/feat/single-login` (2138668, then cd1b379 with the final UI pass). Read: task-4 round 2, task-5 rounds 3 and 4, task-7 round 2, task-2-fix-report, progress.md rulings and final-ui-report.md. Every claim below was checked against the merged code.

### Bug pairs added or changed (20 pairs for 0.15.0, 40 files; the folder holds 6 older pairs with the same date)

New:
- `better-auth-admin-endpoints-bypass-orbit-guards` (13 routes now 404; two kept on purpose).
- `deleted-channel-message-files-stay-readable`.
- `channel-delete-orphans-files`.
- `owner-workspace-delete-keeps-rows-and-files` (the `DELETING` status was never acted on; the owner delete is now a real delete).
- `channel-file-card-name-faint-and-clipped`, written from `final-ui-report.md`. The report says the settled contrast was fine, so the bug file names the cause as the `transition-colors` lag after a theme flip, plus the missing `max-w-full`.
- `last-admin-deletes-own-account` (Profile delete path; Task 4 round 2).
- `user-ticket-api-leaks-admin-ids` (main returned `assignedTo` and message `authorId` to the ticket's owner).
- `admin-support-routes-trust-request-bodies` (help PATCH and the admin ticket routes).
- `open-ticket-limit-race`.

Renamed and rewritten: `channel-attachment-upload-fails-on-foreign-key` is now `channel-attachment-upload-always-fails` (migration 0048 is two statements, the upload route inserts the row first, the 20-upload cap, the link transaction, `sweepChannelAttachments`).

Updated, no new pair: `workspace-force-delete-leaves-files-and-unescaped-name` (now through `deleteWorkspaceFiles`), `support-ticket-sequence-missing-row` (this is the "first-support-ticket-fails-on-fresh-database" pair; I kept its name instead of adding a duplicate), `help-article-publish-ignored-on-create`.

I checked each new bug on `main`. All are pre-existing. The return-path normalization pair stays out of the CHANGELOG.

### Docs changed

- `docs/trash.md`: owner delete and force delete both call `deleteWorkspaceFiles`, files first, and a failure keeps everything. The stale "(pre-existing) no cleanup" sentence is gone. Channel and message deletes are mentioned.
- `docs/agents.md`: the "failed delete doesn't stop" sentence is replaced.
- `CLAUDE.md`: File Uploads (channel upload order, the 20-upload cap, the link transaction, `lib/channel-attachment-sweep.ts`, a files-first rule for storage-backed deletes); Trash (`deleteWorkspaceFiles` in `lib/workspace-storage.ts`, the owner delete, the sweep inside `trash.auto-purge`); Auth (Better Auth `/api/auth/admin/*` is 404 except two routes, server-side `auth.api` still works, `assertAdminChangeAllowed` and `assertNotLastAdminAccount`); Account Deletion (last-admin refusal).
- `docs/authentication.md`: section 7 last-admin refusal and audit order; section 9 "Better Auth's admin routes answer 404".
- `DEPLOYMENT.md` "Upgrading to 0.15.0": migration 0048 is described as exactly `SET LOCAL lock_timeout = '5s'` and `DROP NOT NULL` (the earlier "deletes `pending` rows" bullet is gone, matching the shipped SQL); Better Auth admin endpoints 404; the owner workspace delete is permanent at once, and a workspace already stuck in `DELETING` is finished with the Orbit force delete; channel and message deletes; the last-admin protection. The `/admin` redirects and the `APP_URL` development note were already there.
- `docs/bugs/`: the pairs above.

### Checks

- `node scripts/sync-readme.mjs --check` in a container: in sync.
- `grep` for the old names (`unsent-channel-attachments`, `sweepUnsentChannelAttachments`, `fails-on-foreign-key`, "(pre-existing)") in `CLAUDE.md`, `DEPLOYMENT.md` and `docs`: no hits.

### Notes for you

- The legacy-link test exemption for `lib/auth-disabled-paths.ts` is in the final UI pass (9030d0b), so that known red is closed.
- Task 5's report says channel files of failed uploads from before this release can't be swept. The DEPLOYMENT note does not repeat it; the channel bug pair does.
- The earlier "Deviations" item 1 (the migration) is settled: the heading names 0048.

## CHANGELOG lines for the lead (replaces the list above)

Only changes since 0.14.0. The return-path normalization bug never shipped, so it has no line.

### Added
- Orbit has Tickets and Help center (Support), an Overview with live counts, Analytics, an Audit log, a searchable Users list with a user page (sessions, workspaces, impersonation) and Workspaces. They replace the old `/admin` pages.
- Email and password sign-in is on `/login` for everyone. "Email me a magic link instead" is the secondary button when SMTP is configured or the app is not in production. "Forgot password?" shows whenever SMTP is configured, and without SMTP in production the form tells people to ask an admin.
- A page that needs a login brings you back to where you were (`?next=`). An admin who opens an Orbit link while signed out lands on it after signing in.
- Orbit keeps the last live admin: demoting, banning or deleting the only active admin is refused, even when two admins act at the same moment. "Delete account" on the Profile page refuses the only active admin too.
- Channel attachments work. A file waits as an unsent upload (up to 20 per person) until the message is sent, and a daily job removes uploads that were never sent after 24 hours.

### Changed
- The `/admin` panel is gone. Every `/admin/*` URL redirects (307) to its Orbit page, and `/admin/login` redirects to `/login`.
- The sign-up switch in Orbit → Settings → Authentication is called "Open sign-up". It controls only who can create an account, and the login form no longer changes with it.
- `/forgot-password` and `/reset-password` follow SMTP only. A reset also lets a magic-link or Google user add a password.
- Impersonation starts from Orbit → Users → a user, and "Exit impersonation" returns to that user's page. The route refuses admins and your own account.
- Better Auth's admin HTTP endpoints under `/api/auth/admin/*` answer 404, except `stop-impersonating` and `has-permission`.
- The owner's "Delete forever" for a workspace now deletes it for good (it used to leave every row and file in place). The Orbit force delete needs the workspace name in the request. Both delete the stored files first and refuse, keeping everything, if a file can't be deleted.
- Deleting a channel or a channel message deletes its files first.
- Migration `0048` makes `channel_message_attachment.message_id` nullable (a quick `DROP NOT NULL` with a 5-second lock timeout).
- A reply to a ticket and a help article are validated: length limits, types, and an existing admin for assignment.

### Removed
- `GET /api/admin/dashboard`, `GET /api/admin/analytics/feature-usage`, `GET /api/admin/users`, `GET` and `DELETE /api/admin/users/[id]`, and `POST /api/admin/users/[id]/ban` and `/unban`. Orbit pages read the data on the server.
- The "Recent Email Outbox" card on `/dashboard`.

### Fixed
- A password set on the Profile page could not be used on `/login`, and a first admin on an instance without SMTP could not sign in there.
- `/complete-profile?next=/\evil.com` could redirect to another site.
- `/dashboard` showed every signed-in user the subjects of the instance's five newest emails.
- Attaching a file in a channel always failed with a 500 and left the file in storage.
- Deleting a channel message left its files in storage and readable. Deleting a channel left its files in storage.
- Force deleting a workspace left its task attachments, inline images and channel files in storage, and put the unescaped workspace name into the notice email.
- The first support ticket on a new install failed with a 500. Two simultaneous creates could pass the open-ticket limit.
- The ticket page returned the ids of the admins who handled a ticket to its owner.
- The Publish switch did nothing when creating a help article, and help article edits were not validated.
- `%` and `_` in the Orbit audit log search matched as wildcards.
- Banning, demoting or deleting an admin left the sessions they had opened as other users alive for up to an hour.
- Two admins demoting or banning each other at once could leave the instance with no admin, and the only admin could delete their own account.
- Any admin session could call Better Auth's admin endpoints and skip Orbit's rules, and `list-user-sessions` returned live session tokens.
- In channels, the file name on a file card could look faint right after a theme change, and a long name ran off a narrow screen.

### Upgrade notes
- Back up first. Migration `0048` runs automatically. See DEPLOYMENT.md § 8, "Upgrading to 0.15.0".
- A workspace an owner deleted before this release stays `DELETING` with its rows. Finish it with the force delete in Orbit → Workspaces.
- Reverse-proxy rules that special-cased `/admin` can be removed. Scripts that called `/api/auth/admin/*` or the removed `/api/admin/users` routes get 404.
