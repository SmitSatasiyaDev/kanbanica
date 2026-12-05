# Task 7 report: My Tasks "Waiting on you" section and sidebar count

Branch `wt-13-task7` from `ef94d4d`. No migration, no schema change.

## Changes

- `lib/my-tasks-waiting.ts` (new, client-safe; imports only `import type` from the waiting queue service)
  - `splitWaitingFirst<W extends { id: string }, T extends { id: string }>(waiting: W[], tasks: T[]): { waiting: W[]; rest: T[] }` (F16 signature). `rest` drops waiting ids; `waiting` keeps its order and extra fields.
  - `waitingSubLine(waiting: Pick<WaitingTask["waiting"], "movedBy" | "since">): { byAgent, lead, tail, text }`. Text is `"Moved here by {name} · {relative}"`, or `"Waiting since {relative}"` with no mover. `{relative}` is date-fns `formatDistanceToNow(..., { addSuffix: true })`. `byAgent` is true only when `movedBy.type === "agent"`.
- `components/my-tasks/my-tasks-view.tsx`
  - Fetches `getMyTasks` and `getWaitingOnMe` together (`Promise.all`); each half keeps its previous data when it fails.
  - Silent refetch (F12): the skeleton shows only on the first load; a request counter drops a stale slow answer; `useRealtimeRefetch` calls the same fetch. Groups are keyed, so a collapsed group stays collapsed (checked live).
  - With waiting tasks and no `focus` param, a `"Waiting on you"` group (`HourglassMediumIcon`, `text-warning`, count) is first in `groups`, so Prev/Next includes it. Its tasks leave the other groups. Search applies to it. A `focus` link hides it and shows the old list.
  - Header count is the distinct total (assigned plus waiting-only). The empty state and "Clear search" use the same total.
  - `TaskRow` gets optional `subLine`, `Group` gets optional `renderSubLine` (F16). The sub-line sits under the existing breadcrumb: muted `text-xs text-base-content/60`, wraps instead of truncating (at 390 the Task column is about 270 px), `AgentBadge` after the name for agent moves, full date and time in a `title` in the user's time zone.
- `components/workspace/workspace-shell.tsx`
  - `useSWR<{ count: number }>("/api/me/waiting-on-me", ..., { refreshInterval: 30_000 })` and `useRealtimeRefetch(() => refreshWaiting())`, placed after the notifications SWR.
  - My Tasks nav item: `badge: count > 0 ? count : null`, plus `badgeLabel` `"{n} waiting on you"`. F13: the link keeps "My Tasks" in its name. The badge is `aria-hidden` with `title`, an `sr-only` span carries the text, and the link has the same `title`. Accessible name read in the browser: `My Tasks 5 waiting on you`.

## Tests

- `lib/my-tasks-waiting.test.ts`: 7 tests (the two named in the brief, order and extra fields, waiting-only task, three sub-line cases with fake timers). Red first: the module was missing and the file failed to import; then green.
- `pnpm typecheck` clean. `pnpm lint:tokens` clean. `pnpm test` (Docker, own node_modules volume): 3754 passed.
- Biome: the new files are clean. In the two edited files every remaining finding is pre-existing (`useImportType` on the existing imports, `noJsxPropsBind`, `noLeakedRender`, `useExhaustiveDependencies` on the existing `taskNav` memo). My own `&&` renders were turned into ternaries.

## Rendered (BrowserOS Neo, Docker preview stack from this worktree, torn down afterward)

Seed: owner "Maya Torres", teammate "Jonas Weber", one project, a `waiting_on_owner` status, five waiting tasks (an agent move, a person's move, no mover, a long title, and one assigned to the teammate that the viewer's own agent moved) plus three other tasks.

- 1440 dark and light: group first, five rows with sub-lines, badge 5, header "8 tasks" (distinct), long title ellipsized by the existing row rule.
- 390 dark: no horizontal overflow (scrollWidth 390), sub-lines wrap, badge visible in the drawer. A first pass used truncation and clipped "Moved here by" to "M.."; changed to wrapping.
- 390 light was not rendered separately; the light check was at 1440 only.
- `?focus=assigned`: group hidden, header "7 tasks" (the old behavior).
- Search "migration": the group shows 1 row.
- Live: moved a task out of Waiting from a second tab. The first tab updated within about 2 s: group 5 to 4, badge 5 to 4, collapsed group stayed collapsed, no skeleton.
- Empty queue: moved the rest out by SQL (no realtime event), the badge cleared by the 30 s poll without a reload; after reload no section and no badge.
- Per the F12 ruling, live refresh covers the open workspace; other workspaces update after a reload or visit (the badge polls every 30 s for all).

## Concerns

- Pre-existing, not changed: the group header button in `my-tasks-view.tsx` has no `:focus-visible` style of its own.
- The sub-line uses the middle dot join as the brief specifies verbatim.
- F5 (Task 3 narrowing the queue in SQL) keeps the same `WaitingTask` shape, so nothing here depends on it.

## Cleanup

Preview stack, its postgres, its volumes and the per-task `kanbanica-13t7-node-modules` volume are removed. No remote host used. No background tasks remain.

## Fix round 1

Review minors, all fixed on top of `546435d`:

1. **Fetch no longer drops a half.** `Promise.all` became `Promise.allSettled`. New pure helper `tasksFromSettled(result)` in `lib/my-tasks-waiting.ts` returns the tasks of a fulfilled result, or `null` for a rejected call or an `{ error }` answer; the view then keeps the previous data for that half. No unhandled rejection on the realtime path.
2. **One date formatter per time zone.** New `formatWaitingDate(iso, timeZone)` in `lib/my-tasks-waiting.ts` caches `Intl.DateTimeFormat` in a module-level Map; `WaitingSubLine` uses it instead of building one per row per render.
3. **Group header focus ring.** The group header button has `rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100`.
4. **Sidebar link `title` removed.** The badge keeps its `title`; the sr-only span still gives the name.
5. **Dropped the redundant `groups.length === 0`** from the "Clear search" condition (it sits inside the empty-groups branch).

Tests (written first, 5 failed for the missing exports, then passed): `lib/my-tasks-waiting.test.ts` now has 12 tests, adding three for `tasksFromSettled` (fulfilled, error result, rejected) and two for `formatWaitingDate` (zone conversion, one formatter reused per zone). `pnpm typecheck` clean, `pnpm lint:tokens` clean, biome clean on the two lib files with the same findings as before in the view, full `pnpm test` 203 files and 3759 tests passed.

Re-rendered at 1440 dark on a fresh preview stack (torn down afterward): Tab from the Group By button lands on the "Waiting on you" header and shows a 2 px ring (`rgb(240, 242, 245)` with a 1 px offset gap), no outline. The sidebar link name reads "My Tasks 5 waiting on you", the link has no `title`, and the badge `title` is "5 waiting on you".
