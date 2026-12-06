### Task 6: Overview, Analytics, Audit log

**Model:** sonnet

**Files:**
- Create:
  - `lib/orbit/overview.ts` + test, `lib/orbit/analytics.ts` + test.
  - `app/(orbit)/orbit/analytics/page.tsx`, `app/(orbit)/orbit/audit-log/page.tsx`, `components/orbit/audit-log/orbit-audit-log.tsx`.
- Modify: `app/(orbit)/orbit/page.tsx`.
- Delete: `app/api/admin/dashboard/route.ts`, `app/api/admin/analytics/feature-usage/route.ts`.
- Sources: those two routes (move their queries), `git show 'v0.14.0:app/admin/(protected)/page.tsx'`, `'…/analytics/page.tsx'`, `'…/audit-log/page.tsx'`.

**Interfaces:**
- Consumes: Task 2 pieces.
- Produces:
  - `signupWindows(now: Date): { todayStart: Date; monthStart: Date }` (UTC midnight and UTC first of the month).
  - `getOrbitOverview(now?: Date): Promise<{ totalUsers: number; totalWorkspaces: number; totalTasks: number; openTickets: number; newSignupsToday: number; newSignupsThisMonth: number; outboxEmails: number; recentActivity: OrbitAuditRow[] }>`
    - `totalTasks` ANDs `notDeleted()`. `recentActivity` is the 20 newest `audit_logs` rows.
  - `analyticsWindowStart(now: Date): Date` (now minus 30 days).
  - `getFeatureUsage(now?: Date): Promise<{ tasksPerDay; commentsPerDay; spacesPerDay; totals: { tasks; comments; spaces } }>` (the route's queries, verbatim).

- [ ] **Step 1: Write the failing tests:**
  - `overview.test.ts`: "signup windows use UTC": `signupWindows(new Date("2026-12-06T23:30:00Z"))` → `2026-12-06T00:00:00.000Z` and `2026-12-01T00:00:00.000Z`. Also `new Date("2026-01-01T00:00:00Z")` → itself twice.
  - `analytics.test.ts`: "the window is 30 days" → `analyticsWindowStart(new Date("2026-12-06T00:00:00Z"))` is `2026-11-06T00:00:00.000Z`.
- [ ] **Step 2: Run them to see them fail.** Run in Docker: `pnpm vitest run lib/orbit/overview.test.ts lib/orbit/analytics.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Overview: keep the current header and add the stats below. `StatBlock`s: "Users", "Workspaces", "Tasks", "Open tickets" (links to `/orbit/tickets`), "Signups today", "Signups this month", "Outbox emails", "Queue states".
  - Keep "Recent users", with each row linking to `/orbit/users/[id]`.
  - Add a "Recent activity" Card + Table ("Time", "Action", "Actor", "Entity") with a "View audit log" link.
  - Analytics: a server page with three stat cards ("Tasks", "Comments", "Projects") and the "Tasks created, last 30 days" table.
  - Audit log: a client list on `/api/admin/audit-log` with `useDebouncedSearch` (placeholder "Search by action…"), Table and `OrbitPagination`.
  - Delete the two routes.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check:**
  - The Overview numbers match a SQL count.
  - The analytics table shows today's tasks.
  - Audit log search for `orbit.` and page 2.
  - Mobile, dark mode.
- [ ] **Step 6: Commit** `feat(orbit): overview stats, analytics and audit log`.

**Acceptance:** The legacy dashboard, analytics and audit log have Orbit homes. No server page fetches its own `APP_URL`.

---

