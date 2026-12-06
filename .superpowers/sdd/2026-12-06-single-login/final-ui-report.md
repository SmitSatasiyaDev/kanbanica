# Final UI fix pass report (0.15.0)

Status: DONE. Branch `wt-15-final-ui`, base `origin/feat/single-login` (`db71b50`). Not pushed.

## What changed

| Item | Fix |
|---|---|
| 1. `legacy-admin-removed.test.ts` | `lib/auth-disabled-paths.ts` added to `EXEMPT_FILES` next to `lib/return-path.ts`, with a comment: it lists Better Auth's `/admin/*` API routes that are switched off, a block list and not a link to the removed UI. The link pattern and every other file stay strict. Passes against the whole tree. |
| 2. Orbit users pages | The users list table and the user detail workspaces and sessions tables are wrapped in `OrbitTableScroll` (labels "Users", "Workspaces", "Sessions"). The user pages never used `OrbitLoadError` (they call `notFound()`), so there was nothing to pass `backHref` to. A bad id fell through to the app-wide "Page not found" card, whose only action is "Go back home". New `app/(orbit)/orbit/users/[id]/not-found.tsx` (client module) renders `OrbitPageHeader` ("User not found", keeps the `h1`) and `OrbitLoadError` with `backHref="/orbit/users"` and `backLabel="Back to users"`, the same pattern as workspace and ticket detail. The existing `notFound()` test is unchanged. Also: the long-email cell in the users list got `min-w-48 whitespace-normal` because `break-all` did nothing in a nowrap cell and the email ran into the Role column at 390. |
| 3. Channel file card | `components/channel/channel-message-list.tsx`: see below. |

## Bug pair for item 3 (for `docs/bugs/`)

Symptom: in a chat channel, the file name on a sent file attachment card reads faint right after the theme is switched to light. Second symptom found while measuring at 390: a card with a long file name runs past the right edge of the screen and its download icon is clipped, instead of truncating.

Measured, settled state: the name is `rgb(15,17,23)` on `rgb(255,255,255)`, 18.87:1 in light, and `rgb(240,242,245)` on `rgb(22,26,32)`, 15.57:1 in dark. The size line is 4.94:1 light and 6.31:1 dark. So the card is not faint once the page has settled. I could not reproduce a faint name in a loaded page.

Root cause of the faint name: the message row and the file card carried `transition-colors` (150 ms). The name sets no color of its own, so it inherits the card's animating `color`. After the `dark` class flips, the rest of the page switches at once while the card text and card background trail it. Read in the same call as the flip (dark to light): card text still `rgb(240,242,245)`, card background still `rgb(22,26,32)`, and the card border already switched; during the animation the light text sits on a card that is turning white. In a throttled or background tab the transition can hold for far longer, which is how it reads as a faint name in a screenshot. The cause is the transition, not a token value.

Root cause of the clipping: the card anchor is a flex item in a `flex-wrap` row with no `max-w-full`, so `truncate` on the name never engaged (card right edge 423 at a 390 viewport).

Fix: removed `transition-colors` from the row and the card (the hover tint now switches at once), set `text-base-content` on the card and on the name, added `max-w-full` to the card, `title={att.fileName}` on the name (full text on hover), and the app focus ring on the card (`focus-visible:ring-2 ring-base-content ring-offset-1 ring-offset-base-100`, `outline-none`). After the fix, read in the same call as a flip: name `rgb(15,17,23)` (light) and `rgb(240,242,245)` (dark) with no lag; 4 combinations (1440 and 390, light and dark): name 18.87 / 15.57, size 4.94 / 6.31, card right edge 366 at 390, no horizontal overflow.

Files for the bug pair: `components/channel/channel-message-list.tsx`, `components/channel/channel-message-list.test.ts`.

Not touched, as instructed: `app/actions/channel.ts`, `app/api/channel-attachments/**`, `lib/unsent-channel-attachments.ts`, workspace delete code. I also left `components/channel/channel-composer.tsx` alone. Its pending-upload chip also inherits color and has no `transition-colors`, so it shows no faint name (measured `rgb(15,17,23)`), but it has no `title` on its truncated name; that file is likely close to the other agent's unsent-attachment work.

## Files

- `app/legacy-admin-removed.test.ts`
- `app/(orbit)/orbit/users/page.tsx`
- `app/(orbit)/orbit/users/[id]/page.tsx`
- `app/(orbit)/orbit/users/[id]/not-found.tsx` (new)
- `app/(orbit)/orbit/users/[id]/not-found.test.ts` (new, source checks: not-found back link and `use client`, table wrappers on all three tables)
- `components/channel/channel-message-list.tsx`
- `components/channel/channel-message-list.test.ts` (new, source checks)
- `.claude/agent-memory/anthology-ui-designer/reference-css-trap-transition-colors-inherited-text.md` (new, committed with `git add -f`)

## Tests

Docker, `node:26-bookworm-slim`, volume `kanbanica-15tfinal-nm` (removed):
`pnpm vitest run app/legacy-admin-removed.test.ts "app/(orbit)" components/orbit components/channel lib/auth-disabled-paths` gives `Test Files 18 passed`, `Tests 112 passed`. `pnpm typecheck` clean. `pnpm lint:tokens` clean (run on the earlier tree, before the not-found, channel and cell edits; the later runs repeated typecheck). Changed files formatted with `biome format --write` only. Full suite not run (CI does).

Deviation from test-first: I did not run `legacy-admin-removed` red before the edit (the failure came from the task text), and I wrote the two new test files after the table wrappers were already in, so I never saw them fail. The not-found and channel checks would fail without their edits (no file; `transition-colors` present).

## Render check (BrowserOS Neo, throwaway Docker stack, torn down)

Seeded: admin, owner, a user with a very long email and name, three workspaces (one with a very long name), a channel with a message holding a PDF card (long name) and a text card. A temporary `allowedDevOrigins` in `next.config.mjs` was reverted (`git status` clean).

- `/orbit/users/<id>` (user with two workspaces, one session): 1440 light and dark, 390 light and dark. At 1440 the tables fit (no note, not a tab stop). At 390 both tables are 356 wide in a 576 scroll box, the note shows above each, the box is `role=region`, `tabindex=0`, labelled "Workspaces" and "Sessions", page scrollWidth 390. A 2-line name `h1` (64 px) at 390 is the clamp, not overflow.
- `/orbit/users` list: same at 1440; at 390 the table scrolls (356 in 827) with the note and no page overflow, the long email wraps inside a 192 px cell.
- Bad id `/orbit/users/nope`: 404 status, `h1` "User not found", one link "Back to users" to `/orbit/users`, no overflow, 1440 and 390, light and dark. Before the fix it showed "Page not found" with "Go back home".
- Channel with file cards: 1440 and 390, light and dark; contrast numbers above; the long name now truncates with an ellipsis and the download icon shows.
- Not rendered: keyboard focus ring on the file card (class added, not exercised); the real upload flow past the composer chip (the chip showed an error state because the seeded stack has no storage set up); Orbit pages other than the users pages.

Teardown: stack, network and volumes removed, `/tmp` compose folder left (outside the repo), my tab closed, no background tasks remain.

## Worth remembering

- Project-map: no new piece. `not-found.tsx` sits beside the user detail page.
- Memory note saved: transition-colors on a wrapper lags inherited text on theme flip.
- Shell fix report said the users detail page should render `OrbitPageHeader` above `OrbitLoadError`; done through `not-found.tsx` because the page throws `notFound()`.
