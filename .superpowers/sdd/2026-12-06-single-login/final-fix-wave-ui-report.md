# 0.15.0 final fix wave: UI report

Status: DONE. Branch `wt-15-fw-ui`, base `origin/feat/single-login` (2e5b334). Not pushed.

## What changed

### final-review-bc.md Part B

| Finding | Fix |
|---|---|
| B-I1 | `OrbitTableScroll` on the tickets table (`Support tickets`), each help center category table (`<category> help articles`) and the overview Recent activity table. At 390 each shows the "wider than the screen" note and the table box is a keyboard stop. |
| B-I2 | New `components/orbit/orbit-link-focus.ts` (`ORBIT_LINK_FOCUS`, same string as `LINK_FOCUS` on the users pages). Used on the workspace name and owner links, the workspace member link, and the ticket subject and submitter links. |
| B-M1 | Workspaces list, tickets list, ticket messages and help center use `OrbitDateTime` (viewer zone, UTC in the tooltip). Dates in lists use `variant="date"`. The overview and audit log keep `formatInstant` with the admin's saved time zone, as the review asked. |
| B-M2 | Tickets list and workspaces list load with skeleton rows (the audit log pattern). Workspace detail loads with the same two skeleton blocks as ticket detail. |
| B-M3 | Tickets list: title, reason line and a "Clear filters" button when a search or status tab is active; a different line when nothing exists yet. Workspaces list: "Clear search" when a search is active. |
| B-M4 | New `OrbitBackLink` (ghost `Button asChild` with the arrow). Used on ticket detail, workspace detail, the four settings sub-pages (labels now "Back to settings") and queue detail ("Back to queues"). |
| B-M5 | Eyebrows follow the rail groups: People (workspaces list and detail), Support (ticket detail error header), Insights (analytics, audit log), System (email, queues, queue detail, integrations, settings and its four sub-pages). The overview has no eyebrow (its rail group has no label). |
| B-M6 | `OrbitLoadError` alert is `rounded-xl` plus `overflow-hidden`. Without the clip the Alert's square side stripe poked out of the rounded corners (seen in the first render). |
| B-M7 | Overview recent users show "Admin" or "User". |
| B-M8 | New `workspaceApiUrl(id)` (`components/orbit/workspaces/workspace-url.ts`) encodes the id. Used for the detail GET and the DELETE. |
| B-M9 | Tickets list uses the `pageChoice` pattern: the page belongs to the search and the status tab it was chosen for, so a new search or tab makes no fetch of the old search. |
| B-M10 | Not done. `users/[id]/page.tsx` is a BE file. See "For the lead". |
| B-M11 | Overview description: "Users, workspaces, support, analytics and system health." |

### Channel composer chip (`components/channel/channel-composer.tsx`)

I could not reproduce a dark chip in light theme: in the default theme the old chip was white on white with a light border. I hardened it instead of guessing:
- Surface and text come from tokens: `bg-elevated border-base-300 text-base-content`. The error tint background is gone; an error keeps `border-error/50` and its message uses `text-error`.
- `title` on the file name and on the error line; both truncate.
- `max-w-full`, and the remove button is `shrink-0`, so nothing overflows at 390 (chips at x 16 to 230, scrollWidth 390).
- The remove button has `aria-label="Remove <file name>"` and a keyboard-only focus ring.
- Contrast (composited, measured in the browser): file name 18.9:1 light and 12.9:1 dark; size line (`text-base-content/70`) 7.1:1 in both; error line 4.8:1 light and 5.2:1 dark. Identical across all 11 `data-theme` values, in light and dark.

If the lead's original report came from a specific color theme or a transition, please send the screenshot; the measurements above cover every theme in `globals.css`.

## Tests

- New `components/orbit/orbit-consistency.test.ts` (17 tests: source checks for each finding, `ORBIT_LINK_FOCUS` ring rule, `workspaceApiUrl` encoding). RED run before the code: 3 failed (the composer ones; the rest passed only because the helper files already existed when I first ran it, which was after I wrote the components).
- Run in the throwaway stack's app container (own `node_modules` volume, worktree mounted): `pnpm vitest run components/orbit components/channel "app/(orbit)"` gives 17 files, 97 tests passed. `pnpm typecheck` clean. `pnpm lint:tokens` clean. `biome format --write` on the files I touched only.
- Full suite not run (CI does).

## Render check (BrowserOS Neo, throwaway Docker stack, torn down)

Seeded: admin and member users, 2 workspaces (one with a very long name), 3 tickets (one with a long subject), 3 help articles in 2 categories, audit rows, a channel. Worker started once so queue pages exist.

- 390: `/orbit`, `/orbit/tickets`, `/orbit/tickets/<long subject>`, `/orbit/help-center`, `/orbit/workspaces`, `/orbit/workspaces/<long name>`, `/orbit/workspaces/nope`, `/orbit/settings`, `/orbit/settings/authentication`, `/orbit/queues`, `/orbit/queues/trash.auto-purge`: scrollWidth 390 on all; every h1 one line except the two long titles, which are two lines; scroll notes and tab-stop regions present on tickets, help center (one per category), workspaces and overview Recent activity; back links and eyebrows as listed above.
- 1440: overview (light), tickets (light and dark), help center (dark), workspaces (empty search, dark), settings/mcp (light, back link aligned with the heading), analytics, audit log, email, integrations, queue detail: scrollWidth 1440, correct eyebrows.
- Dark and light both rendered for the tickets, workspaces, help center, composer and workspace-not-found pages.
- Keyboard: Tab reaches the ticket subject, submitter, workspace name and owner links; each shows the ring (`rgb(22,26,32) 1px` offset plus `rgb(240,242,245) 3px` in dark) with `:focus-visible` true. The ring comes only from `focus-visible:` classes, so a mouse click shows none (also asserted by the test).
- Empty states: tickets "zzzz" shows "No tickets found / No tickets match this search and status. / Clear filters", and Clear filters restores 3 rows. Workspaces shows "No workspaces found / No workspace name matches this search. / Clear search".
- Composer chips at 390 and 1440, light and dark, long name, a normal file and an error chip.
- Not rendered: the workspace detail skeleton and the ticket list skeleton (they flash for a few ms on localhost; covered by the source test only); a real 401/403 load error; the help center new/edit/delete dialogs (not changed); the overview on a screen with more than 5 users.
- Dev-origin note: `next.config.mjs` got a temporary `allowedDevOrigins` for the run and was reverted (`git status` shows it clean).

## For the lead (files outside my part)

These are in the BE part's files, so I did not touch them:
- B-M10: `app/(orbit)/orbit/users/[id]/page.tsx:68-70` should pass no `description` when the title is the email.
- Eyebrows to match the rail: `users/page.tsx:67` is "Admin", should be "People". `users/[id]/page.tsx:69` and `users/[id]/not-found.tsx:13` say "User"; "People" matches the rest.
- The users pages keep their own copy of `LINK_FOCUS`. It is the same string as the new `ORBIT_LINK_FOCUS` in `components/orbit/orbit-link-focus.ts`; BE can import the shared one.
- `users/[id]/page.tsx` ban-reason alert has `rounded-xl` and may show the same square side stripe at the corners that I fixed in `OrbitLoadError` with `overflow-hidden`. Worth one look.
- User detail back link is still the text link; the ghost-button form is `OrbitBackLink` (`components/orbit/orbit-back-link.tsx`).

For the docs part: no user-facing behavior changed beyond copy and layout. Project-map line to add: `components/orbit/` also holds `orbit-back-link.tsx` (the one back link), `orbit-link-focus.ts` (`ORBIT_LINK_FOCUS`, keyboard ring for row links) and `workspaces/workspace-url.ts` (`workspaceApiUrl`).

## Files

Changed: `app/(orbit)/orbit/{page,analytics/page,audit-log/page,email/page,integrations/page,queues/page,queues/[name]/page,settings/page,settings/authentication/page,settings/github/page,settings/mcp/page,settings/notifications/page}.tsx`, `components/channel/channel-composer.tsx`, `components/orbit/orbit-load-error.tsx`, `components/orbit/support/{orbit-help-center,orbit-ticket-detail,orbit-tickets-list}.tsx`, `components/orbit/workspaces/{orbit-workspace-detail,orbit-workspaces-list}.tsx`.
New: `components/orbit/orbit-back-link.tsx`, `components/orbit/orbit-link-focus.ts`, `components/orbit/orbit-consistency.test.ts`, `components/orbit/workspaces/workspace-url.ts`.

## Notes

- Process slip: one early edit to the tickets list imports ran through a short script instead of the Edit tool. The result was checked and is the same as an Edit would have produced.
- Memory note saved: `.claude/agent-memory/anthology-ui-designer/reference-orbit-seed-columns-and-fake-uploads.md` (git-ignored, committed with `git add -f`).
- Teardown: stack, network, volumes (including `kanbanica-15fwui-nm`) removed; my tab closed; device-metrics override cleared; no background tasks remain.
