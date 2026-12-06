### Task 2: Orbit shell, shared client pieces, legacy deletion, Admin Console links

**Model:** sonnet (UI; the moves and deletions are mechanical)

**Files:**
- Create:
  - `components/orbit/orbit-nav.ts` + `orbit-nav.test.ts`, `components/orbit/orbit-sidebar.tsx`.
  - `components/orbit/orbit-fetcher.ts` + `orbit-fetcher.test.ts`, `components/orbit/orbit-load-error.tsx`, `components/orbit/orbit-pagination.tsx`.
  - `app/(orbit)/orbit-page-guards.test.ts`, `app/legacy-admin-removed.test.ts`, `app/admin-console-links.test.ts`.
- Move (`git mv`, then edit):
  - `components/admin/orbit-page-header.tsx` → `components/orbit/orbit-page-header.tsx`.
  - `components/admin/impersonation-banner.tsx` → `components/orbit/impersonation-banner.tsx` (+ `userId` prop, exit to `/orbit/users/${userId}`).
- Delete: `components/admin/admin-sidebar.tsx`; all of `app/admin/` (11 files listed in Ruling 16).
- Modify:
  - Import lines in `app/(orbit)/layout.tsx` (use `OrbitSidebar`) and the 11 Orbit pages that import `@/components/admin/orbit-page-header`.
  - `app/(app)/[workspaceId]/layout.tsx` (banner import, `userId={session.user.id}`).
  - `components/scaffold/app-shell.tsx` ("Admin Console" ×2), `scripts/create-admin.ts` (one message).
  - `app/api/admin/users/[id]/impersonate/route.test.ts` (append one banner test).

**Interfaces:**
- Produces:
  - `components/orbit/orbit-nav.ts`:
    - `type OrbitNavIcon = "overview" | "users" | "workspaces" | "tickets" | "help" | "analytics" | "audit" | "email" | "queues" | "integrations" | "settings"`
    - `type OrbitNavItem = { href: string; label: string; icon: OrbitNavIcon }`
    - `type OrbitNavGroup = { label: string | null; items: readonly OrbitNavItem[] }`
    - `ORBIT_NAV: readonly OrbitNavGroup[]` (Ruling 13; the first group has label `null` and holds Overview)
    - `isOrbitNavActive(pathname: string, href: string): boolean`
  - `OrbitSidebar({ email }: { email?: string })`.
  - `components/orbit/orbit-fetcher.ts`:
    - `class OrbitFetchError extends Error { status: number }`
    - `orbitFetcher<T>(url: string): Promise<T>` (throws `OrbitFetchError` when `!res.ok`)
    - `orbitLoadErrorMessage(error: unknown): string` (copy in Global Constraints)
  - `OrbitLoadError({ error }: { error: unknown })`: `Alert` `variant="destructive"` with the message and a "Reload" `Button` that calls `window.location.reload()`.
  - `OrbitPagination(props: { page: number; totalPages: number } & ({ onPageChange: (page: number) => void } | { hrefFor: (page: number) => string }))`:
    - Renders nothing when `totalPages <= 1`.
    - Otherwise "Previous" / "Page {page} of {totalPages}" / "Next" as outline `sm` Buttons, as `Link`s when `hrefFor` is given.
  - `OrbitPageHeader` at `@/components/orbit/orbit-page-header`.
  - `ImpersonationBanner({ name, userId }: { name: string; userId: string })`.

- [ ] **Step 1: Write the failing tests.**
  - `orbit-nav.test.ts`:
    - "overview is active only on /orbit": `isOrbitNavActive("/orbit/users", "/orbit") === false`, `isOrbitNavActive("/orbit", "/orbit") === true`.
    - "items match on a segment boundary": `("/orbit/users/abc", "/orbit/users")` → true; `("/orbit/usersx", "/orbit/users")` → false.
    - "the nav lists exactly the Ruling 13 items in order": the flattened labels equal `["Overview","Users","Workspaces","Tickets","Help center","Analytics","Audit log","Email","Queues","Integrations","Settings"]`, the group labels equal `[null,"People","Support","Insights","System"]`, and the hrefs are unique.
  - `orbit-fetcher.test.ts` (stub `globalThis.fetch`):
    - "a 403 throws OrbitFetchError with status 403".
    - "returns parsed JSON on 200".
    - "maps 403 to the access-ended copy": `orbitLoadErrorMessage(new OrbitFetchError(403))` equals the exact copy; a 404 and a plain `Error` map to their copy.
  - `app/(orbit)/orbit-page-guards.test.ts`: "every Orbit page calls requireAdmin". Every `page.tsx` under `app/(orbit)/orbit` (recursive) contains `requireAdmin(`.
  - `app/legacy-admin-removed.test.ts`:
    - "app/admin and components/admin are gone" (`existsSync` false).
    - "no source links to a legacy /admin page": scan `.ts`/`.tsx` under `app/`, `components/`, `lib/`, `hooks/` (skipping test files) for `/["'\`]\/admin(\/|["'\`?])/`. No match is allowed (`/api/admin` does not match).
  - `app/admin-console-links.test.ts`:
    - "both shells link Admin Console to /orbit": `components/workspace/workspace-shell.tsx` and `components/scaffold/app-shell.tsx` contain `Admin Console` and `href="/orbit"`, and neither contains `Admin Panel`.
    - "Orbit header says Admin Console": `orbit-sidebar.tsx` contains it.
  - `impersonate/route.test.ts`, appended: "the exit banner returns to the Orbit user page". `components/orbit/impersonation-banner.tsx` contains `` `/orbit/users/${userId}` `` and not `/admin`.
- [ ] **Step 2: Run them to see them fail.** Run in Docker: `pnpm vitest run components/orbit app/\(orbit\)/orbit-page-guards.test.ts app/legacy-admin-removed.test.ts app/admin-console-links.test.ts 'app/api/admin/users/[id]/impersonate'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The nav data, then `OrbitSidebar`: copy the current `AdminSidebar`, drop `ADMIN_NAV_ITEMS`, `isOrbit` and the `/admin/login` sign-out branch, and render the groups (group label: `text-2xs font-semibold uppercase tracking-wider text-slate-500 px-3 pt-4 pb-1`).
  - The fetcher, error and pagination pieces.
  - Moves and import updates, deletions, app-shell copy, the script message.
- [ ] **Step 4: Run the tests to see them pass.** Run in Docker: same command, then `pnpm typecheck && pnpm lint:tokens && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, dev server in Docker):
  - The sidebar shows the five groups. Not-yet-built links 404 for now (Tasks 4 to 7).
  - The active state works on `/orbit/settings/github`.
  - Mobile drawer at 390 px.
  - Dark mode.
  - `/admin/queues` → `/orbit` (catch-all).
  - In the workspace app at 390 px, the drawer shows "Admin Console".
- [ ] **Step 6: Commit** `refactor(orbit): grouped sidebar, shared client pieces, remove legacy admin UI`.

**Acceptance:** `app/admin/` and `components/admin/` are gone, Orbit shows the final navigation, and the shared pieces exist for Tasks 4 to 7.

---

