# Task 7 report: Orbit Support (tickets, ticket detail, help center)

Status: DONE_WITH_CONCERNS (concerns below are about pre-existing behavior, none block the merge).

Branch `wt-15-task7`, based on `91ee9e0`, then merged `origin/feat/single-login` (`6c25612`, Task 2) as the lead asked.

## Commits
- `c76c37c` feat(orbit): support tickets and help center
- Follow-up commit on the same branch: help center create fix, fixed-width tables, and this report.

## Files
Created:
- `app/(orbit)/orbit/tickets/page.tsx`, `app/(orbit)/orbit/tickets/[id]/page.tsx`, `app/(orbit)/orbit/help-center/page.tsx` (each calls `requireAdmin()`; metadata "Support tickets", "Ticket", "Help center").
- `components/orbit/support/orbit-tickets-list.tsx`, `orbit-ticket-detail.tsx`, `orbit-help-center.tsx`.
- `components/orbit/support/ticket-status.ts` and `ticket-status.test.ts`.
- `components/orbit/support/send-json.ts` (not in the brief): a small helper for the mutating calls. It checks `res.ok` and throws an `Error` carrying the server's `error` text, so each caller toasts `body.error`.

No API route was touched.

## Interfaces exported (as in the brief)
- `TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "CLOSED"] as const`
- `ticketStatusLabel(s: string): string` (unknown value returned as given)
- `ticketMessageTone(m): "note" | "admin" | "user"` (`note` wins over `admin`)
- Extra: `type TicketStatus`, `type TicketMessageTone`.

## Task 2 swap (done after the lead's message)
Stand-ins were in `components/orbit/support/task2-standins.tsx` and `@/components/admin/orbit-page-header`. Swapped to:
- `orbitFetcher` from `@/components/orbit/orbit-fetcher` (tickets list, ticket detail, help center)
- `OrbitLoadError` from `@/components/orbit/orbit-load-error` (all three)
- `OrbitPagination` from `@/components/orbit/orbit-pagination` (tickets list; `onPageChange`)
- `OrbitPageHeader` from `@/components/orbit/orbit-page-header` (tickets page, help center page, ticket detail)

`task2-standins.tsx` is deleted. `grep -rn "SWAP\|standins"` in my files returns nothing.

## Tests
TDD: wrote `ticket-status.test.ts` first; run before the module existed failed ("no tests", import error); after: 7/7 pass.

Commands, in Docker (container `kanbanica-15t7-test`, volume `kanbanica-15t7-nm`):
- `pnpm vitest run components/orbit "app/(orbit)" app/legacy-admin-removed.test.ts app/admin-console-links.test.ts` -> 6 files, 27 tests pass. This includes Task 2's `orbit-page-guards.test.ts`, which confirms my three pages call `requireAdmin(`.
- `pnpm typecheck` -> clean.
- `pnpm lint:tokens` -> clean.
- `pnpm exec biome format --write` on my files only. `biome check` still lists `noJsxPropsBind`, `noLeakedRender` and inline `type` import findings, the same kinds the repo carries (lint is advisory; inline `type` is the repo convention).
- Full `pnpm test` not run (the dispatch says CI runs it).

## Render check (BrowserOS Neo, throwaway stack on port 3970, now torn down)
Seeded: 3 users via the sign-up API, one ticket through `/api/support/tickets`, 55 tickets and 3 messages and 3 help articles by SQL.

Checked on the merged Task 2 shell:
- Tickets list at 1440 dark: search ("attach" -> 1 ticket), status tabs (In progress -> 19), pagination (Page 1 of 2, 50 rows, then 6 rows).
- Ticket detail: reply (toast "Reply sent.", Open ticket moved to In progress by the server), internal note ("Add note" label, note tone with Internal note badge), status Select to Closed (toast, trigger updated).
- Help center: create with Publish on, edit (prefilled), Unpublish/Publish row toggle, delete confirm dialog and delete.
- 390 wide, light theme: tickets list, ticket detail, help center, new-article dialog. No horizontal page overflow (`scrollWidth` 390), tabs fit exactly (358 of 358), tables scroll inside their card.
- Dark theme: tickets list, ticket detail, help center, delete dialog.

Not rendered: 1024 and 768 widths; the load-error state (403/404) on the three pages; the keyboard focus ring on the new controls (they use the `components/ui/` primitives unchanged); the mobile drawer.

## Deviations and decisions
1. Help center create: the create route (`POST /api/admin/support/help`) ignores `isPublished`, so the legacy Publish switch in the New dialog did nothing (seen in the render check: the article came out as Draft). The client now sends a second `PATCH {isPublished: true}` after a successful create. If the second call fails, a toast says the article was created as a draft. The route is unchanged, as the brief requires. A cleaner fix would be to make the route accept `isPublished`; I left that for a follow-up.
2. Delete dialog shows the article title as a third line under the exact copy.
3. Ticket detail has a "Back to tickets" button and a labeled Status select beside it (`OrbitPageHeader` has no action slot). Header copy is the exact "{category} · Submitted by {email}" string; the submitter link to the user page exists only in the list.
4. Ticket status badges: the Badge primitive has no fill, so open/in progress/closed are told apart by text color (success / base-content / muted).
5. Success toasts added: "Reply sent.", "Note added.", "Status changed to X.", "Article created.", "Article saved.", "Article published.", "Article unpublished.", "Article deleted.". Failures toast the server's `error`, with a fallback per action.
6. Loading states are a table row "Loading…" (list) or Skeleton blocks (detail, help center); errors render `OrbitLoadError`.
7. Help center tables use `table-fixed` with column widths so the categories line up and stay scrollable at 390.

## Concerns for the lead
- Pre-existing bug, not in this task: on a fresh database `support_ticket_sequence` has no row (migration `0005` creates the table only; nothing inserts `id = 1`), so `createTicket` (`lib/support/tickets.ts`) throws `Cannot read properties of undefined (reading 'nextNum')` and `POST /api/support/tickets` answers 500 for the first ticket on every new install. I seeded the row by hand for the check. Needs a bug pair under CLAUDE.md "Bug Fix Documentation" plus an upsert or a seed in a migration (a migration is out of this plan's "no migration" ruling, so the code fix is `INSERT ... ON CONFLICT DO NOTHING` before the update in `lib/support/tickets.ts`).
- A very long ticket subject (200 characters is allowed) wraps to 4 lines at 390 in `OrbitPageHeader`. The header is Task 2's file; `break-words` or a clamp could go there.
- Message and user text is rendered as React text (no HTML), so no escaping issue here.

## For the docs task
- Orbit Support lives at `/orbit/tickets`, `/orbit/tickets/[id]` and `/orbit/help-center`; the legacy `/admin/tickets`, `/admin/tickets/:id` and `/admin/help-center` redirects (Ruling 8) land on them.
- Project map line to add: `components/orbit/support/` - Orbit tickets list, ticket detail and help center client components (`ticket-status.ts` holds the status labels and message tones; `send-json.ts` the mutating-call helper) on the unchanged `/api/admin/tickets/**` and `/api/admin/support/help/**` routes.

## Fix round 1

Items 1 to 3 of the concerns above are now fixed. Deviation 1 and the first two concerns in the sections above are superseded by this section.

### 1. First ticket on a fresh database (500)
- Symptom: on a new install, the first `POST /api/support/tickets` answers 500 (`TypeError: Cannot read properties of undefined (reading 'nextNum')`). No user can file a ticket until someone inserts a row by hand.
- Root cause: `nextTicketNumber` in `lib/support/tickets.ts` ran `UPDATE support_ticket_sequence SET value = value + 1 WHERE id = 1 RETURNING ...`. Migration `0005` creates the table but nothing inserts the `id = 1` row, so the UPDATE matched nothing, returned no row, and `rows[0].nextNum` threw.
- Fix: one atomic statement, `INSERT INTO support_ticket_sequence (id, value) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET value = support_ticket_sequence.value + 1 RETURNING value AS "nextNum"`. The first ticket inserts the row at 1, later ones bump it. Concurrent first tickets cannot both insert: the loser waits on the row lock, then bumps.
- Test `lib/support/tickets.test.ts` (3 tests): "creates the sequence row on first use instead of failing" renders the executed SQL and asserts `INSERT INTO support_ticket_sequence`, `ON CONFLICT (id) DO UPDATE` and `RETURNING`; it failed before the fix (`expected 'UPDATE support_ticket_sequence SET va…' to contain 'INSERT INTO support_ticket_sequence'`). The other two pin the `TKT-0001` / `TKT-0123` formatting.
- Real Postgres check: fresh database, empty `support_ticket_sequence`, three simultaneous `POST /api/support/tickets` calls from one user returned 201, 201, 201 with `TKT-0001`, `TKT-0002`, `TKT-0003`.

### 2. Publish on create
- `app/api/admin/support/help/route.ts` POST now reads `isPublished`. Absent is a draft; a boolean is passed on; anything else (a string, a number, null, an object) returns 400 `{ error: "isPublished must be true or false" }`.
- `createHelpArticle` (`lib/support/help-articles.ts`) takes `isPublished` (default false) and stores `publishedAt` (now when published, otherwise null), matching what `updateHelpArticle` does when publishing.
- The client's second PATCH is removed from `orbit-help-center.tsx`.
- Tests: `app/api/admin/support/help/route.test.ts` (403 for a non-admin, `isPublished: true` passed through, draft when false or missing, 400 for non-booleans) and `lib/support/help-articles.test.ts` (published with a publish time; draft without). All six failed before the change.
- Rendered: a new article with the switch on came out Published, and the page made one POST and no PATCH.

### 3. Long titles in the page header
- `components/orbit/orbit-page-header.tsx`: the `h1` now has `line-clamp-2 break-words` and `title={title}`; the full text stays in the DOM, so screen readers still read all of it. A one-line static test, `components/orbit/orbit-page-header.test.ts`, pins the classes.
- Rendered at 390 (light): the 104-character seeded subject clamps to 2 lines with an ellipsis (`scrollHeight > clientHeight`, `title` holds all 104 characters), no horizontal overflow.
- Other Orbit pages that use the header (`/orbit`, `/orbit/users`, `/orbit/settings`, `/orbit/tickets`) measured at 390: 1 line, not clamped, no overflow. Their titles are short fixed strings, so the clamp never applies; the other callers are the same.

### Checks
- `pnpm vitest run lib/support app/api/admin components/orbit "app/(orbit)" app/legacy-admin-removed.test.ts app/admin-console-links.test.ts` -> 12 files, 49 tests pass.
- `pnpm typecheck` clean; `pnpm lint:tokens` clean; `biome format` clean on the touched folders.
- Render-check note: the dev server entered a full-reload loop on a stale `.next` directory; deleting `.next` and restarting fixed it. The login page redirects as soon as the sign-in call sets the session, so sign in from `/api/auth/ok` rather than `/login`.

## Cleanup
Container `kanbanica-15t7-test` and volume `kanbanica-15t7-nm` removed at the end; compose stack torn down with `down -v`; `next.config.mjs` restored (the `allowedDevOrigins` line was temporary and is not committed); my browser tab closed; no background jobs remain.
