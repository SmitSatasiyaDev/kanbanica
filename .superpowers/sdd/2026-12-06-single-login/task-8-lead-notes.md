# Task 8 (docs): lead's notes

Each item here must appear in the docs or the CLAUDE.md block. Check every claim against the code on feat/single-login.

## Bug pairs (docs/bugs/2026-12-06-*). One pair per bug, matching titles.
- password-set-on-profile-but-no-login-field (from the plan)
- return-path-normalization-open-redirect: Task 1. `/..//evil.com` normalized to `//evil.com`; the raw `/\` form was accepted before 0.15.
- dashboard-shows-instance-email-subjects (ruling L2, Task 1)
- workspace-force-delete-leaves-files-and-unescaped-name (L3, Task 5): task files, inline images and channel message files; the fix is files first, a 502 if any delete fails, a server-side name confirm, and an escaped email.
- support-ticket-sequence-missing-row (Task 7 fix round; see task-7-report)
- help-article-publish-ignored-on-create (Task 7 fix round)
- audit-log-search-wildcards (Task 6 fix round)
- ban-and-delete-keep-impersonation-sessions (Task 4 fix round M5)
- last-admin-demotion-race (Task 4 fix round I2)
- Any more that the reports' fix rounds name (Task 5 minor 4: channel attachment "pending" rows, if confirmed)

## Other doc points
- DEPLOYMENT or the dev docs: with APP_URL unset in dev, a signed-out /orbit redirects to localhost:3000 (the proxy builds the redirect on APP_URL).
- CLAUDE.md "Trash": workspace force delete now deletes files first.
- CLAUDE.md Auth "Legacy admin impersonation": the route stays at app/api/admin/users/[id]/impersonate. The banner exits to /orbit/users/<id>. Admin targets and the caller themselves are refused with 403 (Task 4 M4). /admin is gone (all of it redirects to Orbit).
- CLAUDE.md project structure: drop app/admin (legacy); add proxy.ts.
- The login form always shows password sign-in. "Forgot password?" shows when SMTP is configured. The Orbit switch is labelled "Open sign-up" (task-3-report).
- Read every task report (task-1..7-report.md, with their fix rounds) for "docs" notes.
- The lead will send a short follow-up when the remaining fix rounds land. Add those then.
