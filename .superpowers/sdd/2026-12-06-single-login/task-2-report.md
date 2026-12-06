# Task 2 report: Orbit shell, shared client pieces, legacy deletion, Admin Console links

Status: DONE. Branch `wt-15-task2`, base `origin/main` (91ee9e0).

## What changed

- New `components/orbit/orbit-nav.ts`: `ORBIT_NAV` (Ruling 13, five groups, first group label `null`), `isOrbitNavActive`, and the `OrbitNavIcon`, `OrbitNavItem`, `OrbitNavGroup` types, exactly as the plan names them.
- New `components/orbit/orbit-sidebar.tsx`: `OrbitSidebar({ email })`. Same dark rail, emerald active state and mobile drawer as before. Renders the groups with the specified label class. The ADMIN items, `isOrbit` and the `/admin/login` sign-out branch are gone; sign out goes to `/login`. Added `aria-current="page"` on the active item and a `focus-visible` inset emerald ring on every link and button in the rail (the old sidebar had no keyboard focus style). The nav scrolls (`overflow-y-auto`) because 11 items plus group labels exceed short viewports.
- New `components/orbit/orbit-fetcher.ts`: `OrbitFetchError` (`status`), `orbitFetcher<T>`, `orbitLoadErrorMessage` with the Global Constraints copy.
- New `components/orbit/orbit-load-error.tsx`: `OrbitLoadError({ error })`, a destructive `Alert` with a "Reload" button (`window.location.reload()`) in `AlertAction`.
- New `components/orbit/orbit-pagination.tsx`: `OrbitPagination` with `onPageChange` or `hrefFor`. Renders nothing when `totalPages <= 1`. With `hrefFor`, enabled controls are `Button asChild` + `Link`; a disabled end is a disabled `Button`. Server-component friendly (no `"use client"`, so `hrefFor` can be passed from a server page).
- Moved with `git mv`: `orbit-page-header.tsx` and `impersonation-banner.tsx` into `components/orbit/`. The banner takes `userId` and exits to `` `/orbit/users/${userId}` ``.
- Deleted: all of `app/admin/` (11 files) and `components/admin/admin-sidebar.tsx`; `components/admin/` no longer exists.
- Edited: `app/(orbit)/layout.tsx` (uses `OrbitSidebar`), the 11 Orbit pages' header import, `app/(app)/[workspaceId]/layout.tsx` (banner import and `userId={session.user.id}`), `components/scaffold/app-shell.tsx` ("Admin Console" twice), `scripts/create-admin.ts` ("Sign in at /login with the password you provided.").

## Tests

New files: `components/orbit/orbit-nav.test.ts`, `components/orbit/orbit-fetcher.test.ts`, `app/(orbit)/orbit-page-guards.test.ts`, `app/legacy-admin-removed.test.ts`, `app/admin-console-links.test.ts`; one test appended to `app/api/admin/users/[id]/impersonate/route.test.ts`.

TDD evidence:
- RED (before implementing, container `kanbanica-15t2-test`, same command as GREEN): `Test Files 5 failed | 1 passed (6)`, `Tests 5 failed | 11 passed (16)`. Failures were the expected ones: orbit-nav and orbit-fetcher import missing modules, `app/admin` and `components/admin` still existed, 10 files still matched the legacy link regex, banner file missing. `orbit-page-guards` passed from the start: every existing Orbit page already calls `requireAdmin(`, so it is a regression guard, not a red-green test.
- GREEN: `pnpm vitest run components/orbit "app/(orbit)/orbit-page-guards.test.ts" app/legacy-admin-removed.test.ts app/admin-console-links.test.ts "app/api/admin/users/[id]/impersonate"` gives `Test Files 6 passed (6)`, `Tests 28 passed (28)`.
- `pnpm typecheck`: clean. `pnpm lint:tokens`: clean.
- `pnpm exec biome format --write` run on the new files only. `biome check` on the new files still reports the repo-wide advisory rules (`noJsxPropsBind`, `useImportType` on inline `type` imports, which committed code uses). I did not run the full suite (CI does), per dispatch.

## Render check (BrowserOS Neo, throwaway Docker stack, torn down)

- 1440, dark and light: five groups render; Settings is active on `/orbit/settings/github`; no horizontal overflow (scrollWidth 1440). Rail stays dark in light theme, as before.
- Keyboard: Tab from "Back to app" lands on "Overview" with `:focus-visible` true and a 2px emerald inset ring.
- 390, dark and light: top bar says "Admin Console"; the drawer opens (left 0, width 240), shows all five groups and Settings active, no overflow (scrollWidth 390).
- `OrbitLoadError` and `OrbitPagination` rendered on a scratch page (deleted, not committed) at 390, dark and light: both alerts and the pagination row fit on one line each, no clipping. The scratch page showed the 403 and the generic copy and the "Page 2 of 5" row; `totalPages = 1` rendered nothing.
- Workspace app at 390: the drawer content includes the "Admin Console" link to `/orbit` for an admin.
- Not rendered: `/admin/queues` to `/orbit` (that redirect is Task 1's `next.config.mjs`, not in this base: today `/admin/*` simply 404s); the impersonation banner itself (the page it needs, user detail, is Task 4; the route and exit target are pinned by the static test); `OrbitPagination` with `onPageChange` (no client caller yet). Not-yet-built sidebar links (Tickets, Workspaces, Help center, Analytics, Audit log) 404, as expected.
- Throwaway-stack notes: dev origin needed a temporary `allowedDevOrigins: ["127.0.0.1"]` in `next.config.mjs`, reverted (`git status` shows it unmodified; not committed). The session cookie was dropped twice mid-check (cookie sharing across localhost ports), so I re-signed-in with a page fetch each time.

## Interfaces exported

As in the brief, verbatim: `OrbitNavIcon`, `OrbitNavItem`, `OrbitNavGroup`, `ORBIT_NAV`, `isOrbitNavActive` (`@/components/orbit/orbit-nav`); `OrbitSidebar`; `OrbitFetchError`, `orbitFetcher`, `orbitLoadErrorMessage` (`@/components/orbit/orbit-fetcher`); `OrbitLoadError`; `OrbitPagination`; `OrbitPageHeader` (`@/components/orbit/orbit-page-header`); `ImpersonationBanner({ name, userId })` (`@/components/orbit/impersonation-banner`).

Constructor note: `new OrbitFetchError(status)` takes only the status (message is derived). It is a class instance, so a server component cannot pass it as a prop to `OrbitLoadError`; client components pass the error they caught from SWR, which is the intended use.

## Deviations and stand-ins

- None from the brief. No `// SWAP` stand-ins. Did not touch Task 1's files.
- Small additions beyond the brief: focus-visible ring and `aria-current` in the sidebar, `overflow-y-auto` on the nav, `aria-hidden` on the logo svg, a nav test for hrefs and the unlabeled first group, a nested-path active test.
- `OrbitLoadError` uses the `Alert` primitive's default radius (the primitive is square with a left accent bar; other call sites use it unmodified), not a `rounded-xl` override.

## For the docs task

- CLAUDE.md "Legacy admin impersonation" paragraph: the exit banner now lives at `components/orbit/impersonation-banner.tsx` and returns to `/orbit/users/<id>`. `app/admin/` and `components/admin/` are deleted; the CLAUDE.md project-structure block still lists `app/admin/` as "platform admin panel (legacy — password-based login)" and must drop that line.
- The project-map line for the admin sidebar should read `components/orbit/orbit-sidebar.tsx` fed by `orbit-nav.ts`.
- `scripts/create-admin.ts` now prints the `/login` hint; check docs that quote the old "Login at /admin/login" text.
