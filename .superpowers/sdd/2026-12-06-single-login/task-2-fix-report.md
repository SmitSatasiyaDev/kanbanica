# Task 2 fix report: Orbit shell review findings and Task 5/6 render faults

Status: DONE. Branch `wt-15-t2fix`, base `origin/feat/single-login`, merged to `6d9f232` (Task 3) before committing (fast-forward, no conflict).

## What changed

| Finding | Fix |
|---|---|
| I1 | `app/legacy-admin-removed.test.ts`: `EXEMPT_FILES` holds `lib/return-path.ts`, with a comment saying it lists `/admin` and `/admin/login` as paths a return target may never point at (a block list, not a link). |
| I2 | `orbit-sidebar.tsx`: closed small-screen drawer gets `inert` + `aria-hidden` (state from `matchMedia("(min-width: 1024px)")`, helper `drawerIsHidden` in new `orbit-drawer.ts`), hamburger has `aria-expanded` + `aria-controls`, Escape closes and returns focus to the hamburger, opening moves focus to "Back to app", backdrop click also returns focus. The closed drawer is also `max-lg:invisible`, so nothing is reachable before hydration. Desktop never gets `inert`. |
| I3 | Rail brand label, group labels and email: `text-slate-500` to `text-slate-400` (`#94a3b8`, about 7.7:1 on slate-950). |
| I4 | `OrbitLoadError` takes optional `backHref` / `backLabel`. 404 shows a back link (falls back to "Back to overview" at `/orbit`), never Reload. 401, 403 and everything else keep Reload. Workspace detail and ticket detail pass "Back to workspaces" / "Back to tickets", and on error now render an `OrbitPageHeader` so the page keeps an `h1`. |
| I5 | `app-shell.tsx`: header Admin Console button is `hidden md:inline-flex` (below `md` the nav row already carries the link), and header gap is `gap-3 sm:gap-6`. `/dashboard` and `/dashboard/profile` at 390: scrollWidth 390, one visible Admin Console link. |
| Banner | `impersonation-banner.tsx`: `fixed inset-x-4 bottom-4 mx-auto w-fit max-w-full flex-wrap justify-center`. At 390 it is 358 x 100 (was 330 x 116 with 5 lines); at 1440 one line, 621 wide. The review's suggested `w-[calc(100%-2rem)] max-w-fit` still shrank (the `left-1/2` offset halves the space `fit-content` sees), so it uses inset instead. |
| `OrbitPagination` | New exported `clampPage`; page past the end shows the last page with Next off and Previous pointing at the page before. "Page N of M" has `aria-live="polite"` and `aria-atomic`. New `orbit-pagination.test.ts`. |
| `OrbitFetchError` | New `serverMessage` (from the route's `{ error }`). `orbitLoadErrorMessage` shows it for 4xx other than 401/403/404 (max 200 chars); 5xx stays generic. `orbitFetcher(url, init?)` takes a request init (body, signal); call form without init is unchanged. |
| Drawer motion | `motion-reduce:transition-none`. Opening transitions transform only, closing transform + visibility (see Notes). |
| M1 | Workspaces list description: "1 workspace" / "N workspaces". |
| M2 | Workspace detail stat tiles now use `StatBlock` (same as Overview): left-aligned, `rounded-xl`, `formatCount`. |
| M3 | Workspace detail has a "Back to workspaces" ghost button next to Force delete. |
| M4 | New `components/orbit/orbit-table-scroll.tsx` (`OrbitTableScroll`, `measureScroll`): when a table is wider than its card it shows a note above the table, a right-edge fade while not at the end, and makes the scroll box a keyboard stop (`tabindex=0`, `role=region`, `aria-label`, focus ring). Used on audit log, workspaces list and workspace members. At 1440 the audit table fits, so none of it shows. |

Not touched, per the dispatch: `app/api/admin/workspaces/**`, `app/api/channel-attachments/**`, `app/actions/channel.ts`, `db/**`, `lib/trash*`, `app/actions/orbit-users.ts`, `lib/orbit/users*`, `app/(orbit)/orbit/users/**`, `components/orbit/user-*`, `app/(auth)/**`, `components/common/password-input.tsx`, `components/ui/alert.tsx`, `app/globals.css`. Nothing blocked a fix. `components/orbit/workspaces/*` and `components/orbit/support/*` are not on the list, so M1 to M4 and the I4 pass-through edit them; Task 5 should rebase over those two files if it also changes them.

## Tests

TDD: new tests written first; RED run was `16 failed` across fetcher (server text, init), load error, pagination (clamp, aria-live), drawer, sidebar source, and table scroll.

GREEN (Docker, `node:26-bookworm-slim`, volume `kanbanica-15t2fix-nm`, removed):
`pnpm vitest run components/orbit app/legacy-admin-removed.test.ts app/admin-console-links.test.ts "app/(orbit)" "app/api/admin/users" lib/return-path` gives `Test Files 15 passed`, `Tests 73 passed`.
`pnpm typecheck` clean. `pnpm lint:tokens` clean. Changed files formatted with `biome format --write` only. Full suite not run (CI does).

New test files: `orbit-drawer.test.ts`, `orbit-load-error.test.ts`, `orbit-pagination.test.ts`, `orbit-sidebar.test.ts` (source checks, same style as `orbit-page-header.test.ts`), `orbit-table-scroll.test.ts`. Extended: `orbit-fetcher.test.ts`.

## Render check (BrowserOS Neo, throwaway Docker stack, torn down)

Seeded: admin and a member user, one workspace, 130 audit rows. Sign-in via page fetch before each run.

- 390, dark: `/orbit`, `/orbit/workspaces`, `/orbit/workspaces/ws-solo`, `/orbit/workspaces/nope`, `/orbit/audit-log`, `/orbit/tickets/nope`, `/dashboard`, `/dashboard/profile`: scrollWidth 390 on all, every h1 one line, one visible Admin Console link on the dashboard pages.
- 390, light: `/dashboard` (header fits, link in nav row), `/orbit/workspaces/ws-solo`, `/orbit/tickets/nope` (no overflow), drawer open (focus ring on "Back to app").
- 390, audit log: note above the table, fade on the right edge, scroll box is a tab stop between the search field and Next.
- 1440 dark: workspace detail (left-aligned tiles, back link). 1440 light: workspaces list ("1 workspace"), audit log through Page 1, 2, 3 (Next disabled at 3, `aria-live` text "Page 3 of 3").
- Keyboard at 390: closed drawer `inert: true`, `aria-hidden: true`, `visibility: hidden`; Tab from the top visits Open menu, search, table region, Next (no rail links). Enter on the hamburger: `aria-expanded: true`, focus on "Back to app" (ring visible), Tab goes to Overview. Escape: closed, focus on the hamburger. Backdrop click: same. At 1440 the rail is not inert and rail label color is slate-400.
- 404 pages (`/orbit/workspaces/nope`, `/orbit/tickets/nope`): `h1`, "Not found." and a back link, no Reload, HTTP 200 as before.
- Impersonation banner at 390 and 1440 (impersonated a non-admin through the API).
- Not rendered: `OrbitPagination` with `hrefFor` in a live page (covered by unit tests; no server caller yet); a real 401/403 (unit tests only, copy unchanged); Reload variant after a forced error (unit tests only); `/orbit/users/<id>` (Task 4).
- Dev-origin note: `next.config.mjs` got a temporary `allowedDevOrigins` for the run and was reverted (`git status` shows it clean).

## Interfaces added or changed

- `OrbitLoadError({ error, backHref?, backLabel? })`.
- `OrbitFetchError(status, serverMessage?)` with `.serverMessage: string | null`; `orbitFetcher<T>(url, init?)`.
- `clampPage(page, totalPages)` exported from `orbit-pagination.tsx`.
- `drawerIsHidden({ isDesktop, open })` (`orbit-drawer.ts`).
- `OrbitTableScroll({ children, label })`, `measureScroll` (`orbit-table-scroll.tsx`).

## For Tasks 4 to 7 and the docs task

- Users detail (Task 4): pass `backHref="/orbit/users"` and `backLabel="Back to users"` to `OrbitLoadError`, and render an `OrbitPageHeader` above it so a missing user keeps an `h1`. Wrap any table that can be wider than 390 in `OrbitTableScroll`.
- Docs: `OrbitPagination` is client or server safe only by prop (`onPageChange` needs a client module). Project-map line: `components/orbit/` holds `orbit-sidebar.tsx` (fed by `orbit-nav.ts`, `orbit-drawer.ts`), `orbit-fetcher.ts`, `orbit-load-error.tsx`, `orbit-pagination.tsx`, `orbit-table-scroll.tsx`.
- The review's cosmetic title note (`Orbit` vs "Admin Console" in `<title>`) was not in the fix list and is unchanged.
- The `OrbitLoadError` `Alert` stays square (`Alert` is `rounded-none` app-wide); not changed.

## Notes

- Visibility and focus: a drawer that fades `visibility` cannot take focus in the commit that opens it. The open state transitions transform only, so visibility flips at once. Saved as a memory note.
- Memory note saved: `.claude/agent-memory/anthology-ui-designer/reference-css-traps-drawer-and-fixed-banner.md` (git-ignored, committed with `git add -f`).
- Teardown: stack, network, volume `kanbanica-15t2fix-nm` and `/tmp` compose folder removed; my tab closed; no background tasks remain.
