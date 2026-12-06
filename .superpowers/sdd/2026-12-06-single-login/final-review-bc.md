# Kanbanica 0.15.0 final review, parts B (UI) and C (docs)

Reviewer: anthology-reviewer (Sonnet). Read-only; no package manager, no host commands.

## Scope note: the tree moved during the review

The brief says the branch is at db71b50 and that Task 5 round 4 and the final UI pass are not merged. While I was reading, `feat/single-login` in the merged-tree worktree advanced to **cd1b379** ("Merge branch 'wt-15-final-ui'"), after 2138668 ("Merge branch 'wt-15-task5'", which carries T5 rounds 2, 3 and 4 including migration 0048). Everything below is checked against cd1b379. The two "in progress" items are therefore merged, and I did not flag the pieces that landed in them (users-page `not-found.tsx`, `OrbitTableScroll` on the users tables, the legacy-admin test exemption, the channel file card). The docs were written against T5 round 3 (`final-c-docs.diff` is from db71b50) and are now stale against round 4; that is finding C-I1.

I diffed against `git show v0.14.0:app/admin/...`, `app/api/admin/...` and `components/admin/...` for the feature comparison.

## Verdict

**Part B (UI): approve with fixes. Part C (docs): request changes.** No Critical. 7 Important, 16 Minor. The UI is consistent where one agent built it and drifts on the pages built by three different agents; no feature of the old /admin panel is lost. The docs are accurate for the login, return-path, redirect and impersonation claims I checked against code, but they are stale against T5 round 4 and miss T4 round 2 (Better Auth admin routes switched off, sole-admin self-delete refused), and two operator-facing statements are now false.

Counts: Critical 0 / Important 7 / Minor 16 (Part B: 2 Important, 11 Minor. Part C: 5 Important, 5 Minor).

---

## Part B: UI

### What I checked and found fine

- Every sidebar item has a page: `/orbit`, `/orbit/users`, `/orbit/workspaces`, `/orbit/tickets`, `/orbit/help-center`, `/orbit/analytics`, `/orbit/audit-log`, `/orbit/email`, `/orbit/queues`, `/orbit/integrations`, `/orbit/settings` (all 11 `page.tsx` exist, each calls `requireAdmin()`; `app/(orbit)/orbit-page-guards.test.ts` pins it).
- Feature parity with v0.14.0 `/admin`, page by page. Nothing lost:
  - Dashboard: all six counters (users, workspaces, tasks, open tickets, signups today, signups this month) and Recent Activity are on `/orbit` (`app/(orbit)/orbit/page.tsx:60-120`, plus new outbox and queue counters).
  - Users: name/email search, All/Active/Banned filter, paging, link to detail (`users/page.tsx`). Detail: status, role, email verified, joined, ban reason, workspaces table, sessions table, ban/unban, impersonate, delete with the same confirm copy (`users/[id]/page.tsx`). New: role toggle, self-protection.
  - Workspaces list (search, owner, status, created, paging) and detail (stats, members, force delete with typed name) are in `orbit-workspaces-list.tsx` and `orbit-workspace-detail.tsx`.
  - Tickets list (search, status tabs, paging), ticket detail (messages, internal note, reply, status select), Help center (grouped list, new/edit/publish/delete), Analytics (three totals, 30-day table), Audit log (search, paging, five columns).
  - Admin sign-out now goes to `/login` (the old one went to `/admin/login`); "Back to app" is kept in the rail.
  - Items that only existed in the API, not the UI, and so are not losses: ban `reason` (the old page always sent `{}`), ticket `assign` (route kept, no UI before or after), `commentsPerDay` and `spacesPerDay` (never rendered).
- No `window.confirm`, no native `<select>`, checkbox or date input in `components/orbit` or `app/(orbit)`. Native `<button>` appears only in the dark rail (`orbit-sidebar.tsx:117,135,244`) and two pre-existing integration forms.
- No retired token names (`bg-background`, `text-muted-foreground`, `bg-destructive` and so on) in Orbit code. Hard-coded `slate-*`/`emerald-*` appear only in the rail, which is a deliberate always-dark surface with its own fixed focus ring.
- Delete dialogs follow the project pattern (circle with `TrashIcon`, bold title, muted text, Cancel + destructive button side by side): users, help articles, workspace.
- "Admin Console" label is in both app shells (`workspace-shell.tsx:1347`, `app-shell.tsx:54,83`) and the Orbit rail. `app/admin-console-links.test.ts` pins it. Below `md` the `AppShell` link moves into the nav row, so it is visible on mobile.
- Focus rings and tokens in the rail, `StatBlock` link, overview recent-users rows, users pages (`LINK_FOCUS`), `PasswordInput` toggle all follow `ring-2 ring-base-content`.
- Impersonation banner exit goes to `/orbit/users/<impersonated user id>` and uses the impersonated session's own id, which is the page the admin started from.

### Important

**B-I1. Two new wide tables have no keyboard-reachable scroll box or "scroll sideways" note.**
`components/orbit/support/orbit-tickets-list.tsx:141` (six columns, `min-w-56` subject) and `components/orbit/support/orbit-help-center.tsx:213` (`min-w-240`, forced wider than a phone) render a bare `<Table>`. The audit log, the workspaces list and detail, and the users tables are wrapped in `OrbitTableScroll`, which exists to make the scroll region focusable and to say that columns are hidden (the UI review made this Important for the audit log). At 390 px a keyboard or screen-reader user cannot scroll these two tables and a sighted user gets no hint.
Fix: wrap both in `<OrbitTableScroll label="Support tickets">` and `<OrbitTableScroll label="Help articles">`. Minor extension of the same fix: the overview Recent activity table (`app/(orbit)/orbit/page.tsx:143`) is four columns and can overflow at 390, so wrap it too (`label="Recent activity"`).

**B-I2. Row links on the workspaces and tickets pages have no focus ring; the project rule requires one.**
CLAUDE.md "UI Consistency" says custom focusable elements outside `components/ui/` use `focus-visible:ring-2 focus-visible:ring-base-content` with the `ring-offset-1 ring-offset-base-100` pair. The users pages and the overview do this (`LINK_FOCUS`). These do not:
- `orbit-workspaces-list.tsx:140` (`font-semibold hover:underline`) and `:152` (owner link)
- `orbit-workspace-detail.tsx:196` (member link)
- `orbit-tickets-list.tsx:179` (subject link; `focus-visible:underline` only) and `:202` (submitter link)
Keyboard focus shows only the browser default outline (there is no `focus-visible` rule in `app/globals.css`), so the three agents' pages look different when tabbing.
Fix: lift the `LINK_FOCUS` string from `users/page.tsx:36` into one shared constant (for example `components/orbit/orbit-link-focus.ts`) and use it on these five links.

### Minor

**B-M1. Four date formats across Orbit.** Users pages use `OrbitDateTime` (viewer zone, UTC tooltip); overview and audit log use `formatInstant(..., adminTimeZone)`; the workspaces list uses `formatDateTime` from `lib/utils` (`orbit-workspaces-list.tsx:30,178`); the tickets list, help center and ticket messages use `new Date(...).toLocaleDateString()` / `toLocaleString()` (`orbit-tickets-list.tsx:212`, `orbit-help-center.tsx:248`, `orbit-ticket-detail.tsx:210`). The same instant reads differently from page to page. Fix: use `OrbitDateTime` (it is a client component, so it works inside the SWR-driven lists) in the workspaces, tickets and help-center code.

**B-M2. Loading states differ.** Audit log: skeleton rows. Tickets list: a "Loading…" text row (`orbit-tickets-list.tsx:159`). Workspaces list and detail: `<Spinner />` (`orbit-workspaces-list.tsx:123`, `orbit-workspace-detail.tsx:80`). Help center and ticket detail: `Skeleton` blocks. Fix: pick the audit-log skeleton rows for tables and the ticket-detail skeletons for detail pages.

**B-M3. Empty states differ.** Users: title, hint and "Clear filters". Audit log: "No entries found" + "Clear search". Tickets and workspaces: a bare "No tickets found" / "No workspaces found" with no clear action when a search or tab is active. Fix: add a clear button (search and status) to the tickets list and a "Clear search" button to the workspaces list, matching the audit-log pattern.

**B-M4. Three back-link patterns.** Users detail: text link with `LINK_FOCUS` (`users/[id]/page.tsx`). Settings sub-pages: padded link with no focus ring (`settings/authentication/page.tsx:22`, `github`, `mcp`, `notifications`, `queues/[name]`). Ticket and workspace detail: ghost `Button asChild` with an icon. Fix: use the ghost `Button asChild` form everywhere (it carries the system focus ring).

**B-M5. Header eyebrows are inconsistent with the rail groups.** The rail groups are People / Support / Insights / System, but Users, Workspaces, Analytics and Audit log all say "Admin", ticket detail's error header says "Admin" while its list says "Support" (`orbit-ticket-detail.tsx:120`), and workspace detail says "Admin" on error and "Workspace" when loaded (`orbit-workspace-detail.tsx:68,137`). Fix: take the eyebrow from the rail group (People, Support, Insights, System) or drop it.

**B-M6. `OrbitLoadError` renders a square-cornered alert.** `components/orbit/orbit-load-error.tsx:34` uses `<Alert variant="destructive">` with no radius; the Alert primitive is `rounded-none` (`components/ui/alert.tsx:9`). The users detail ban-reason alert passes `rounded-xl` (`users/[id]/page.tsx`, "Ban reason"). Rule: all containers use `rounded-xl`. Fix: add `className="rounded-xl"` in `OrbitLoadError`, or change the Alert primitive default and drop the one-off.

**B-M7. Overview shows the raw role string.** `app/(orbit)/orbit/page.tsx:119` prints `{item.role}` ("admin", "user", or null) while the Users page prints "Admin"/"User". Fix: same mapping as `users/page.tsx` (`item.role === ADMIN_ROLE ? "Admin" : "User"`).

**B-M8. Workspace detail builds its API URL from the raw route id.** `orbit-workspace-detail.tsx:57,103` use `/api/admin/workspaces/${id}` unencoded, while ticket detail uses `ticketApiUrl` (`encodeURIComponent`) for the stated reason that a crafted `%2F` id must not reach another `/api/admin` path. The DELETE at line 103 is the sensitive one. Fix: `encodeURIComponent(id)` in both places.

**B-M9. Tickets list resets the page before the debounced query changes.** `orbit-tickets-list.tsx` calls `setPage(1)` in the input handler while `debouncedQuery` still holds the old value, so one fetch goes out with the old search on page 1 before the new one. The workspaces list and the audit log fixed this exact issue (page belongs to the search it was chosen for). Fix: same `pageChoice` pattern as `orbit-audit-log.tsx`.

**B-M10. A user with no name gets the same text twice in the header.** `users/[id]/page.tsx:68-70` passes `title={target.name || target.email}` and `description={target.email}`. Fix: leave `description` out when the title is the email.

**B-M11. The overview description is out of date.** `app/(orbit)/orbit/page.tsx:51` still reads "Operator surface for users, queues, email, and audit-ready admin actions." It now also covers workspaces, support, analytics and the audit log. Fix: shorten to "Users, workspaces, support, analytics and system health."

---

## Part C: docs

### What I checked and found accurate

- Bug pairs: 11 pairs, 22 files, each `2026-12-06-bug-<title>.md` has a matching `-solution-<title>.md`. Symptom, cause and fix match the v0.14.0 code for: password-set-on-profile (`methods.passwordSignup` gated the form), complete-profile backslash (`safeNextPath` was the one-liner), return-path normalization (`parseSafePath` output check), dashboard outbox (`app/dashboard/page.tsx` at v0.14.0 selected `emailOutbox` unfiltered), support ticket sequence (`rows[0].nextNum` on an empty table, no code runs the seed script), help article publish (POST never read `isPublished`), audit-log wildcards, ban/delete impersonation sessions, last-admin race (role change was a bare UPDATE, audit written for a missing user). Exceptions are in C-I1/C-I2 (channel pair and force-delete pair are partly stale).
- `next.config.mjs:42-95` matches the redirect table in `docs/authentication.md` § 8 and DEPLOYMENT, including the `missing: next` rule for `/admin/login` and 307.
- `proxy.ts` (cookie-only, `APP_URL`-based redirect, matcher `/orbit`, `/orbit/:path*`), `lib/return-path.ts` (rules, block list, `isAdminOnlyPath`, `singleParam`), `/post-auth` step order (7 steps, `liveAdminRow` before an Orbit target), `requireAdmin()` (non-admin to `/post-auth`, no session to `/login`), `liveAdminRow`, the impersonate route (Origin 403, self 403, admin target 403, unknown 404), the impersonation banner exit, `assertAdminChangeAllowed` messages, the `/api/admin/**` route table (every route listed exists; `dashboard`, `analytics/feature-usage`, `users`, `users/[id]` GET/DELETE, `ban`, `unban` do not), `legacy-routes-removed.test.ts`: all match the docs.
- Login form: `lib/login-form-layout.ts` and `app/(auth)/_components/auth-form.tsx` match the "login form" table in `docs/authentication.md` for every flag combination (google, magicLink, passwordReset; the sign-up switch is not an input). Copy strings match (`LOGIN_SUBTITLE_*`, `WRONG_PASSWORD_HINT`, `ADMIN_RESET_NOTE`, "Enter your password", "Continue with Google", "or continue with email"). `/forgot-password` returns 404 only without SMTP (`forgot-password/page.tsx:20-22`).
- CLAUDE.md: `/admin` and "legacy" are gone except the intended redirect mentions; the project-structure block drops `app/admin` and adds `proxy.ts`; the MCP rule "Delete and archive tools ... `delete_status`, `archive_task` and `unarchive_task` ... nothing deletes a task" matches `lib/mcp/server.test.ts` (`archive_task`, `unarchive_task`, `delete_status`); `docs/mcp.md:286` and `docs/mcp-user-guide.md:137` agree. I found no stale "only delete_status" sentence.
- `docs/mcp.md` line 71 and 81 fixes are correct (`toggleUserBanAction` deletes sessions; Audit entries show in Orbit → Audit log).

### Important

**C-I1. The docs predate T5 round 4 (merged in 2138668) and are now wrong on files, names and behavior.** Against cd1b379:
- `CLAUDE.md:213` and `docs/bugs/...solution-channel-attachment-upload-fails-on-foreign-key.md:8,15,16` name `sweepUnsentChannelAttachments` in `lib/unsent-channel-attachments.ts` and `lib/unsent-channel-attachments.test.ts`. They are now `sweepChannelAttachments` in `lib/channel-attachment-sweep.ts` (`lib/channel-attachment-sweep.test.ts`). The sweep also retries the files of deleted channel messages, stops after 20 batches of 500 (`CHANNEL_SWEEP_MAX_BATCHES`), and logs `[trash-auto-purge] channel attachments`.
- `CLAUDE.md:165` ("If the row insert fails, the route deletes the stored file first") and the channel solution doc ("If the insert fails, it deletes the stored file") describe the old order. The route now inserts the row first, then uploads the file, and deletes the row if the upload fails (`app/api/channel-attachments/route.ts:105-145`). It also caps a person at 20 unsent uploads (429 "Too many files waiting to be sent...", `route.ts:14,88`). `sendChannelMessage` now posts the message and links the uploads in one transaction and answers "The attachments are no longer available. Upload them again." when nothing is left (`app/actions/channel.ts`).
- `CLAUDE.md:214` and `docs/trash.md:91-96` do not cover `deleteChannel` (files first, answers "Some files could not be deleted. Try again." and keeps the channel), `deleteChannelMessage` (marks it deleted first, then deletes files; readers and the file route refuse a deleted message's files, `lib/file-access.ts`), or `deleteWorkspaceFiles` (`lib/workspace-storage.ts`), now shared by the Orbit force delete and the owner's `deleteWorkspace`. `docs/trash.md:95` says "The `DELETING` workspace status still does **not** clean up storage (pre-existing)". That is now false and the behavior it describes changed: the owner's "Delete forever" used to only set `DELETING` and keep every row and file; `deleteWorkspace` now deletes the files, then the workspace row, and on a failed file returns an error and leaves the workspace `DELETING` for a retry (`app/actions/workspace.ts:1431-1445`). That is a hard-delete behavior change that needs a sentence in CLAUDE.md, trash.md, DEPLOYMENT and the CHANGELOG.
- `docs/bugs/2026-12-06-solution-workspace-force-delete-leaves-files-and-unescaped-name.md` describes the route doing the select and the batching itself; it now calls `deleteWorkspaceFiles` (`app/api/admin/workspaces/[id]/route.ts:15`). The "Files touched" list lacks `lib/workspace-storage.ts` and `lib/workspace-storage.test.ts`.
Fix: update each of those lines to the round 4 names and behavior (list above) and add the new bug pairs in C-I4.

**C-I2. DEPLOYMENT.md describes a migration statement that no longer exists.** Migration `0048_channel_attachment_pending.sql` is now two statements: `SET LOCAL lock_timeout = '5s'` and `ALTER COLUMN ... DROP NOT NULL`. Round 4 removed the dead `DELETE ... 'pending'`. These still say it deletes rows:
- `DEPLOYMENT.md:672` ("It deletes any `channel_message_attachment` row whose `message_id` is `'pending'`").
- `docs/bugs/2026-12-06-solution-channel-attachment-upload-fails-on-foreign-key.md:5` ("The migration also deletes any row whose `message_id` is `'pending'`").
- `.superpowers/.../task-8-report.md:99` CHANGELOG line ("a quick `DROP NOT NULL` plus a no-op delete").
Also `DEPLOYMENT.md:673` names the old log line `[trash-auto-purge] unsent channel uploads`; it is now `[trash-auto-purge] channel attachments` and the job also removes files of deleted messages.
Fix: delete the DELETE bullet (keep "deletes no real data", which is true), correct the log line, and say the sweep also covers files of deleted messages.

**C-I3. T4 round 2 is merged and undocumented (Better Auth admin routes closed, sole admin cannot delete themselves).**
- `lib/auth-disabled-paths.ts` now switches off 13 Better Auth `/admin/*` HTTP routes (`set-role`, `get-user`, `create-user`, `update-user`, `list-users`, `list-user-sessions`, `unban-user`, `ban-user`, `impersonate-user`, `revoke-user-session`, `revoke-user-sessions`, `remove-user`, `set-user-password`) and keeps only `stop-impersonating` and `has-permission`. `docs/authentication.md` § 9 ("Unused email-OTP routes answer 404") and CLAUDE.md say nothing about it; the paragraph still talks about the `emailOTP` plugin only. This is operator-visible (anyone scripting against `/api/auth/admin/*` now gets 404) and security-relevant (those routes bypassed `assertAdminChangeAllowed`, the session cleanup and the audit row; `list-user-sessions` returned live session tokens).
- `deleteAccountAction` now refuses when the user is the only live admin (`app/actions/profile.ts:205-221`, `assertNotLastAdminAccount`), and the audit row is written after the purge. `docs/authentication.md:274-285` (§ 7) still lists four checks "in this order", says the audit entry is written before `purgeUser`, and describes `deleteUserAction` as the last-admin user. CLAUDE.md:171 says only Orbit's `deleteUserAction` uses `beforeDelete`; `deleteAccountAction` uses it too (`profile.ts:213`).
Fix: add an "Admin plugin routes" paragraph to § 9 naming `DISABLED_AUTH_PATHS` and the two kept routes; add a "Last admin" step to § 7 (and fix the audit order); fix the CLAUDE.md `beforeDelete` sentence; add an "Upgrading" bullet in DEPLOYMENT ("`/api/auth/admin/*` except exit-impersonation answers 404"); add the bug pair in C-I4.

**C-I4. Bug pairs are missing for fixes that are on the branch.** CLAUDE.md: "Whenever a bug is fixed, record it as two Markdown files". The lead's notes and the task reports name these; none is in `docs/bugs/`:
1. `channel-message-delete-leaves-files-readable` (T5 r4: `deleteChannelMessage` only set `is_deleted`; files stayed in storage and downloadable; `getChannelMessages` still returned them).
2. `channel-delete-orphans-files` (T5 r4: `deleteChannel` cascade removed the rows that held the keys).
3. `workspace-delete-leaves-files-and-rows` (T5 r4: owner "Delete forever" only set `DELETING`, nothing ever deleted the rows or files).
4. `better-auth-admin-routes-bypass-orbit-guards` (T4 r2, see C-I3).
5. `channel-file-card-lags-on-theme-switch-and-overflows` (final UI pass: `transition-colors` on the row and card animated the inherited text color; the card had no `max-w-full`, so a long file name pushed the download icon off screen at 390 px; the report supplies symptom, cause and fix text).
6. `support-ticket-api-leaks-admin-ids-and-accepts-bad-types` (T7 r2: the user ticket GET returned the admin author id of replies and `assignedTo`; the user POST accepted a numeric `subject`; also `createTicket` counted open tickets before taking the sequence lock). This one is a judgment call; the first half is an information exposure, so I recommend a pair.
Fix: write the six pairs (the reports have symptom, cause and fix ready).

**C-I5. The CHANGELOG lines in `task-8-report.md` are inaccurate in three places and miss eleven changes.** Corrected list is below. Inaccurate: (a) "After sign-in, a page that needs a login brings you back to where you were (`?next=`)" overclaims. Only Orbit does this (`proxy.ts`); `requireSession()` still redirects to bare `/login` (`lib/authz.ts:14`), and `/post-auth` keeps `next` only when it already had one. (b) "Migration `0048` is a quick `DROP NOT NULL` plus a no-op delete" is wrong after round 4 (C-I2). (c) The sweep line omits that it now also covers deleted-message files. Missing: Better Auth admin routes disabled; sole admin cannot self-delete; channel and channel-message delete files; owner workspace delete is now a real delete; 20 unsent uploads cap; support input validation and the ticket-number race; help article validation (400/409); the "Admin Console" rename; the channel file card fix.

### Minor

**C-M1. "Magic link is always available" is stale.** `CLAUDE.md:118` opens with it, then says the button shows only when SMTP is configured or outside production. `DEPLOYMENT.md:225` still lists Magic link as "always on" (the table row at § 3). In production without SMTP the form hides it (`loginFormLayout.magicLinkButton`). Fix: "Magic link works when SMTP is configured (or outside production, where the link is logged)".

**C-M2. `docs/authentication.md` § 8 says "the other lists are client components on the routes below".** The Users list and user pages are server components over `lib/orbit/users.ts`; the same section's last paragraph says so. Fix: "Overview, Analytics and the Users pages read on the server; the Workspaces, Tickets, Help center and Audit log pages are client components over the routes below."

**C-M3. The login-form doc has no combination summary.** The element table is complete, but a reader has to derive the four real situations. Fix: add a four-row table: production + SMTP (password, forgot link, magic button, hint), production without SMTP (password only, subtitle "Sign in with your email and password.", admin-reset note), development without SMTP (password, magic button, no forgot link), development + SMTP (same as production + SMTP). Google adds the button and divider to each.

**C-M4. Solution docs omit test files.** `solution-support-ticket-sequence-missing-row.md` lists only `tickets.test.ts`; `lib/support/tickets.pg.test.ts` and its CI step exist. `solution-help-article-publish-ignored-on-create.md` omits `lib/support/help-article-input.ts` and `read-json-object.ts` (the validator that now guards the route). Fix: add the files.

**C-M5. `README.md:112` says "Admin panel — user management, integration settings...".** It is still true but the product name in the UI is "Admin Console" (Orbit). Fix: "Admin Console (Orbit): users, workspaces, support tickets, help center, analytics, audit log, integration settings".

---

## Corrected CHANGELOG lines for 0.15.0

Replace the lines in `task-8-report.md` with these (US English, matches the code at cd1b379). The return-path normalization bug never shipped, so it has no line.

### Added
- Orbit is now the only admin panel. It has an Overview with live counts and recent activity, a searchable Users list with a page per user (workspaces, sessions, ban, role, delete, impersonation), Workspaces with force delete, Support (Tickets and Help center), Analytics and an Audit log. They replace the old `/admin` pages, and nothing the old pages did is gone.
- Email and password sign-in is on `/login` for everyone. "Email me a magic link instead" is the secondary button when SMTP is configured or the app is not in production. "Forgot password?" shows whenever SMTP is configured. In production without SMTP the form says to ask an admin.
- A signed-out visit to an Orbit page returns you to that page after sign-in. An admin lands on it; anyone else lands in the normal place.
- Orbit keeps the last live admin. Demoting, banning or deleting the only active admin is refused, even when two admins act at the same moment. The only active admin also can't delete their own account.

### Changed
- The `/admin` panel is gone. Every `/admin/*` URL redirects (307) to its Orbit page, and `/admin/login` redirects to `/login`.
- The link to Orbit is called "Admin Console" everywhere, and shows on small screens.
- The sign-up switch in Orbit → Settings → Authentication is now called "Open sign-up". It controls only who can create an account. The login form no longer changes with it.
- `/forgot-password` and `/reset-password` follow SMTP only (they used to need Open sign-up as well). A reset also lets a magic-link or Google user add a password.
- Impersonation starts from Orbit → Users → a user, and "Exit impersonation" returns to that user's page. Admins and your own account can't be impersonated, and the route says so with a 403.
- Better Auth's own admin endpoints under `/api/auth/admin/` now answer 404, except exit-impersonation and the permission check. Orbit does these jobs with the last-admin check, session cleanup and audit log.
- Workspace force delete needs the workspace name in the request, deletes the stored files first (task files including the trash, channel files, agent pictures), and answers 502 and keeps the workspace if a file can't be deleted.
- A workspace owner's "Delete forever" now deletes the workspace and its files. Before, it only hid the workspace and kept every row and file. If a file can't be deleted, the workspace stays closed and the owner can try again, or an admin can finish it in Orbit.
- Deleting a channel deletes its files first. Deleting a channel message deletes its files and they are no longer readable at once; a file that can't be deleted is retried by the daily `trash.auto-purge` job.
- Migration `0048` makes `channel_message_attachment.message_id` nullable. The daily `trash.auto-purge` job also deletes channel uploads that were never sent after 24 hours. A person can have 20 unsent channel uploads at a time.
- Help articles and support tickets check their input: malformed requests now answer 400, and a duplicate help article slug answers 409.

### Removed
- `GET /api/admin/dashboard`, `GET /api/admin/analytics/feature-usage`, `GET /api/admin/users`, `GET` and `DELETE /api/admin/users/[id]`, and `POST /api/admin/users/[id]/ban` and `/unban`. Orbit pages read the data on the server.
- The "Recent Email Outbox" card on `/dashboard`.

### Fixed
- A password set on the Profile page could not be used on `/login`, and a first admin on an instance without SMTP could not sign in there at all.
- `/complete-profile?next=/\evil.com` could redirect to another site.
- `/dashboard` showed every signed-in user the subjects of the instance's five newest emails.
- Force deleting a workspace left its task attachments, inline images and channel files in storage, and put the unescaped workspace name into the notice email.
- Attaching a file in a channel failed with a 500 and left the file in storage.
- Deleting a channel left its files in storage, and deleting a channel message left its files downloadable.
- The first support ticket on a new install failed with a 500, and two people filing tickets at the same moment could skip or burn a ticket number.
- A person's own support ticket page showed the admin's user id and the assignee.
- The Publish switch did nothing when creating a help article.
- `%` and `_` in the Orbit audit log search matched as wildcards.
- Banning, demoting or deleting an admin left the sessions they had opened as other users alive for up to an hour.
- Two admins demoting or banning each other at once could leave the instance with no admin.
- In a channel, a long file name pushed the download icon off the screen, and file cards lagged behind the theme when you switched between light and dark.

### Upgrade notes
- Back up first. Migration `0048` is a quick `DROP NOT NULL` with a 5-second lock timeout. See DEPLOYMENT.md § 8, "Upgrading to 0.15.0".
- Reverse-proxy rules that special-cased `/admin` can be removed.
- Scripts that called `/api/auth/admin/*` or the removed `/api/admin/*` routes will get 404.

---

## Item-by-item answer to the part C checklist

1. Bug pairs, matching names: yes, 11 of 11. Accuracy: 9 accurate; 2 partly stale (channel, force delete; C-I1/C-I2). 6 pairs missing (C-I4).
2. CLAUDE.md updated, nothing stale: `/admin`, "legacy" and the Auth bullets are clean; stale items are lines 118 (C-M1), 165, 171, 213, 214 (C-I1, C-I3). No "only delete_status" sentence is stale (checked CLAUDE.md, docs/mcp.md, docs/mcp-user-guide.md against `lib/mcp/server.test.ts`).
3. DEPLOYMENT "Upgrading to 0.15.0": present, names 0048 and the `/admin` redirects. Wrong on the migration contents and the log line (C-I2); missing the `/api/auth/admin/*` change (C-I3); row at § 3 stale (C-M1).
4. `authentication.md` login form for every combination: yes, correct against code; add a summary table (C-M3).
5. CHANGELOG lines: see C-I5 and the corrected list.

## Skills used

None matched beyond the startup knowledge files (caveman, code-review-checklist, karpathy-guidelines).
