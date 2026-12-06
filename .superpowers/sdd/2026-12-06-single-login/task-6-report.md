# Task 6 report: Orbit Overview, Analytics, Audit log

Branch `wt-15-task6`, based on 91ee9e0, then merged with `origin/feat/single-login` (6c25612, Task 2).

## Commits
- `feat(orbit): overview stats, analytics and audit log` (the work).
- The merge commit with `origin/feat/single-login` (one conflict in `app/(orbit)/orbit/page.tsx`, resolved by keeping this task's page and the real header import), including the SWAP pass below.
- This report, committed after the merge.

## Files
Created:
- `lib/orbit/overview.ts` (+ `overview.test.ts`): `signupWindows`, `getOrbitOverview`, `OrbitAuditRow`, `OrbitOverview`.
- `lib/orbit/analytics.ts` (+ `analytics.test.ts`): `analyticsWindowStart`, `getFeatureUsage`, `FeatureUsage`, `DailyCount`. The queries are the old route's, unchanged.
- `lib/orbit/format.ts` (+ `format.test.ts`): `formatCount`, `formatInstant(value, timeZone)`, `formatDay`, `shortId`. Not in the plan's list; it holds the display rules (month words, named zone, id cut in the middle) shared by the three pages.
- `app/(orbit)/orbit/analytics/page.tsx`, `app/(orbit)/orbit/audit-log/page.tsx`.
- `components/orbit/audit-log/orbit-audit-log.tsx` (client list), `components/orbit/audit-log/audit-entity.tsx` (entity type plus cut id, shared with the overview).
- `components/orbit/insights/stat-block.tsx`: the `StatBlock` used by the overview and analytics (`rounded-xl`, optional `href`, optional `note`). Not in the plan's list; a new folder so it cannot collide with another task.

Modified: `app/(orbit)/orbit/page.tsx`.

Deleted: `app/api/admin/dashboard/route.ts`, `app/api/admin/analytics/feature-usage/route.ts`.

## Interfaces exported (as the brief)
- `signupWindows(now: Date): { todayStart: Date; monthStart: Date }`
- `getOrbitOverview(now?: Date)`: `{ totalUsers, totalWorkspaces, totalTasks, openTickets, newSignupsToday, newSignupsThisMonth, outboxEmails, recentActivity: OrbitAuditRow[] }`. `totalTasks` ANDs `notDeleted()`; `recentActivity` is the 20 newest rows.
- `analyticsWindowStart(now: Date): Date`
- `getFeatureUsage(now?: Date)`: `{ tasksPerDay, commentsPerDay, spacesPerDay, totals: { tasks, comments, spaces } }`
- `OrbitAuditLog({ timeZone }: { timeZone: string })` (client component).

## SWAP(task-2) pass (done after Task 2 merged)
- `OrbitPageHeader`: the three pages now import `@/components/orbit/orbit-page-header` (they used `@/components/admin/orbit-page-header`).
- `orbitFetcher`, `OrbitLoadError`, `OrbitPagination`: `orbit-audit-log.tsx` now imports `@/components/orbit/orbit-fetcher`, `orbit-load-error` and `orbit-pagination` (it used a stand-in file).
- The stand-in file `components/orbit/audit-log/task-2-standins.tsx` is deleted. No `SWAP(` marker is left in my files.

## Page behavior
- Overview: header kept. StatBlocks "Users", "Workspaces", "Tasks", "Open tickets" (links to `/orbit/tickets`), "Signups today", "Signups this month", "Outbox emails", "Queue states" (count of `getQueueSummary()` rows). "Recent users" rows link to `/orbit/users/[id]`. "Recent activity" is a Card with a Table (Time, Action, Actor, Entity) and a "View audit log" button.
- Analytics: three StatBlocks ("Tasks", "Comments", "Projects") and the "Tasks created, last 30 days" table. The table shows the newest day first (the query returns oldest first; the page reverses it).
- Audit log: client list on `/api/admin/audit-log`, `useDebouncedSearch`, `SearchInput` (placeholder "Search by action…"), Table, `OrbitPagination` (`onPageChange`). Loading shows skeleton rows; an error shows `OrbitLoadError`; empty shows "No entries found" and, while searching, a "Clear search" button.
- Times: server pages show times in the viewer's profile time zone (`getUserTimezone`, UTC when unset), and the audit log gets the same zone from its page as a prop, so both pages agree. The zone is named in every value ("2:58 AM UTC").
- No server page fetches `APP_URL`.

## Verification
- Failing first: `pnpm vitest run lib/orbit/overview.test.ts lib/orbit/analytics.test.ts` failed ("Cannot find module").
- After the merge, in Docker (own volume `kanbanica-15t6-nm`): `pnpm vitest run lib/orbit components/orbit "app/(orbit)" app/legacy-admin-removed.test.ts app/admin-console-links.test.ts app/api/admin` gives 10 files, 42 tests, all passing. `pnpm typecheck` clean. `pnpm lint:tokens` clean. `biome check` on my files reports no findings (one `organizeImports` finding after the merge was auto-fixed in that one file, then typecheck was re-run).
- Not run: the full `pnpm test` (left to CI, per the common rules).
- Render check (BrowserOS Neo, throwaway Docker stack, before the Task 2 merge, so the old legacy sidebar showed):
  - Overview numbers match the seeded SQL counts: users 2, workspaces 2, tasks 20 (2 trashed tasks excluded), open tickets 2, signups today 2, this month 2, outbox 7, queue states 0.
  - Analytics shows today (12), yesterday (5) and 8 days ago (3).
  - Audit log: 132 entries, 3 pages of 50. Search `orbit.` gives "78 matching entries" over 2 pages (SQL expectation 78), page 2 has 28 rows, and a search with no match shows the empty state with "Clear search". A 403 (session lost to another local app's cookie) rendered the error alert with "Reload".
  - Widths: 1440 and 390, light and dark; no horizontal overflow of the page at 390 (`scrollWidth` equals `clientWidth`); the tables scroll inside their Card. Keyboard focus on the "Open tickets" block shows the ring on keyboard focus only.
- Not rendered: 1024 and 768 widths (the grids are `grid-cols-2 lg:grid-cols-4` and `sm:grid-cols-3`, no fixed widths); the pages after the Task 2 merge (the swap changed only imports to signature-identical pieces, and typecheck passes). The integration check should open `/orbit`, `/orbit/analytics` and `/orbit/audit-log` once with the new sidebar.
- Throwaway stack and test containers removed; volume `kanbanica-15t6-nm` removed at the end. `next.config.mjs` was edited for the run (`allowedDevOrigins`) and restored; the diff has no change to it.

## Deviations
- Overview "Tasks" and Analytics "Tasks" have the note "Not counting the trash"; signup blocks have a UTC note ("Since 00:00 UTC", "Since the 1st, UTC"). These say which period each number covers.
- Analytics table is newest first (see above).
- `useDebouncedSearch` ignores queries shorter than 2 characters (existing hook behavior), so a single character shows the unfiltered list.
- The audit API treated `%` and `_` in the search text as ilike wildcards; fixed in "Fix round 1" below.

## For the docs task
- `/api/admin/dashboard` and `/api/admin/analytics/feature-usage` are deleted; `/api/admin/audit-log` stays.
- Overview and Analytics read `lib/orbit/overview.ts` and `lib/orbit/analytics.ts` on the server.
- Signup windows ("today", "this month") are UTC.

## Fix round 1: literal `%` and `_` in the audit log search

- Problem: `/api/admin/audit-log` built its pattern as `%${search}%`, so `%` and `_` in the search text acted as wildcards (a search for `_` matched every action).
- The repo has no shared LIKE-escaping helper: `epic-service.ts`, `tag-service.ts`, `project-service.ts`, `task-dependency.ts` and `space-activity.ts` each keep a private copy of the same one-line regex (`/[\\%_]/g`, backslash escape, the PostgreSQL default). I added one exported copy, `lib/like.ts` (`escapeLike`, `likeContains`), with that same rule, and left the five private copies alone.
- `app/api/admin/audit-log/route.ts` now uses `likeContains(search)`.
- `app/api/admin/audit-log/route.test.ts` (new, 6 tests): the mocked db cannot evaluate WHERE, so the test renders the condition the route built with `PgDialect` and matches its pattern against sample actions with a small PostgreSQL-LIKE matcher (`%` any run, `_` one character, `\` escapes). Cases: a non-admin gets 403; `%` matches only the two actions with a percent sign; `_` matches only the three with an underscore; `user_c` does not match `user.created`; a backslash matches only itself; plain `orbit.` still matches as a substring.
- Test first: with the old line restored, 4 of the 6 tests fail; with the fix, all pass.
- Checks in Docker: `pnpm vitest run app/api/admin/audit-log app/api/admin` (3 files, 18 tests pass), then `pnpm vitest run app/api/admin/audit-log` (6 pass) after a last lint tweak, and `pnpm typecheck` clean. `biome check` leaves two findings in the test file (import after `vi.mock`, same pattern as the sibling tests) and one in `route.ts` that was already there (`useImportType` on the inline `type NextRequest`); I did not change them.
- Files: `lib/like.ts`, `app/api/admin/audit-log/route.ts`, `app/api/admin/audit-log/route.test.ts`.
