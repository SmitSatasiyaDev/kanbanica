# Task 8 report: links on task views, link indicators, Links filter

Branch `wt-pm-task8` from 7f822e3, with `feat/pm-card-model` at 934b565 (Task 7 fix round) merged in. No migration, no schema change.

## What was built

- `components/task/task-links.tsx`: `TaskLinks` (Related, Duplicate of, Duplicates, Pull requests and links, hidden count, empty states), the "Add link" popover (kind Select plus the dependency picker's task search through `searchTasksForDependency`, 200 ms debounce, Duplicate of disabled when the task already has an original), the "Add URL" popover (URL, optional title, Detect/Pull request/Branch/Commit/Link, PR state Select shown when the kind is or is detected as a pull request), remove with `toastWithUndo("Link removed", ...)`, PR state Select per row with Edit and a `Badge variant="outline"` pill without it. Exports `countTaskLinks` and `hasLinksToShow`.
- `components/task/task-link-indicators.tsx`: `TaskLinkIndicators({ summary, className, compactDuplicate })`, `PR_STATE_LABELS`, `PR_STATE_TEXT`, `TASK_LINK_FILTER_LABELS`, `TASK_LINK_FILTER_OPTIONS`.
- Task panel and task page: Links under Dependencies (page: an accordion item with a count, opened when it has links, hidden when empty and the viewer can't edit).
- List page: `loadLinkSummaries(taskIds, accessibleSpaceIds, spaceId)` after the agent assignees load; `linkSummary` flows to rows and cards. Indicators sit after `TaskDependencyBadge` on List rows (desktop and mobile card) and Board cards.
- `lib/filters/task-filter.ts`: `LINK_FILTER_OPTIONS`, `LinkFilterOption`, `isLinkFilterOption`, `TaskFilterState.linkFilter`, `FilterableTask.linkSummary`. A task without a summary never matches.
- "Links" facet on List and Board (desktop facet, combined popover, mobile filters sheet), chips, counted in the mobile filter count and reset, persisted in the existing view prefs (`linkFilter`, validated on load).

## Decisions

- `removeTaskLinkAction` on a "Duplicates" row is called from the duplicate's side (`row.taskId`, this task, `duplicate_of`), because the link is owned by the duplicate. Undo re-adds from the same side. That call needs Edit on the duplicate's project; the server's error toasts if the viewer lacks it.
- The PR state pill is `Badge variant="outline"` with explicit `border border-{success|primary|error}/50 text-*` classes. The primitive has `border-0`, so `badge-*` classes alone showed no border (found in the render, fixed).
- Pending state in a row is stored with the state it replaced and stops applying when a reload brings a different one (no effect hook).
- List rows, after the Task 7 fix round: the title has `min-w-24` while the name cell is narrower than 28rem, the cell clips overflow, the Duplicate badge becomes an icon below 28rem (`compactDuplicate`), and the ref chip is hidden below 28rem on rows that have link indicators (rows without links keep the 96px chip). At 1024 with the sidebar open the name cell is 261px; with GH-1042, a PR count and a link count the title would otherwise shrink to about 2 letters. At 1440 (475px cell) the chip and the indicators sit side by side.
- Text on remove buttons: `size-9` below `sm` (36px), 28px from `sm`.

## Verification

- Test first: `pnpm vitest run lib/filters/task-filter.test.ts` failed with 2 failed, 8 passed before the filter code; 10 passed after.
- Docker (node:26, own volume): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 199 files, 3665 tests passed (run once, after the merge).
- `biome check` on the touched files: the remaining findings are the repo's usual classes (`noJsxPropsBind`, `noLeakedRender`); `useImportType`, import order and formatting were fixed on the new files. Not a clean gate.
- Rendered with BrowserOS Neo on a local stack built from this worktree (`next dev` against postgres:16, port 3981, seeded by SQL; owner, edit member, view-only member, a private project):
  - List: 1440 dark and light, 1024 dark (sidebar open), 390 dark (mobile cards).
  - Board: 1440 dark, 390 dark.
  - Task page: 1440 dark, 1024 dark, 390 dark and light; inbox panel 1440 light.
  - Links section: with Edit (all four groups), view-only member (no controls, state as a pill), hidden-project case as a member ("+1 in projects you can't open", on the task related to a private project's task), a duplicate of a hidden original (card shows "Duplicate", tooltip without a number).
  - Interactions: Add link (task picker, kind Select inside the popover, Escape closes only the Select), remove and Undo, Add URL with a GitHub PR URL (detected as pull request, state field appears, saved as `Acme/Web#512`), state change to Merged saved, Links filter Duplicate on Board (persisted after reload, chip and "Filters (1)" at 390).
  - Keyboard: Tab onto Add URL shows the base-content ring with the offset; a mouse click on a fresh page shows no ring.
  - No horizontal overflow at 390 or 1024 on the task page, List or Board.
- Not rendered: Board at 1024 and 768, light mode on Board, List at 768, light mode at 1024. Sprint views carry no indicators (out of scope, Ruling 16).
- Cleanup: preview containers, network, per-run volume and test container removed; tab closed; no remote host used.

## Interfaces for later tasks

- `TaskLinks({ workspaceId, spaceId, taskId, links, externalLinks, canEdit, onChanged, hideHeader? })`, `countTaskLinks(links, externalLinks)`, `hasLinksToShow(links, externalLinks, canEdit)`.
- `TaskLinkIndicators({ summary, className?, compactDuplicate? })`.
- `isLinkFilterOption`, `LinkFilterOption`, `TaskFilterState.linkFilter`, `FilterableTask.linkSummary`.

## Concerns

- `text-primary` for Merged (brief value) reads dim on the dark default theme (dark green): the PR icon and the Merged pill are the least visible of the four states there. Task 7 changed Epic to `text-warning` for the same reason; a ruling on Merged is open (I kept the brief's value).
- The Links section's "+N in projects you can't open" counts every hidden linked task, including hidden blockers (`links.hiddenCount` from Task 4), so it can appear on a task whose visible links are all in Dependencies.
- The ref chip is hidden in narrow List rows that have link indicators (see Decisions); the full ref stays on the panel and page. The coordinator asked for it "always visible"; at 261px it can't fit beside the indicators without making the title unreadable.

## Fix round 1 (review)

Merged `01ba7ff` first.

- Merged uses `text-info` (lead ruling). `PR_STATE_TEXT` in `task-link-indicators.tsx` is the one source: the card icons and the pill text both read it; the pill's outline is a separate `PR_STATE_BORDER` map (`border-info/50` for merged). The stale `badge-*` comment is replaced.
- `TaskLinksView.hiddenLinkCount` (new): `loadTaskLinks` gives `visibleRefs` a `countsAsLink` flag, false for blockers. `hiddenCount` is unchanged (Ruling 14; MCP `get_task` still returns only `hiddenCount`, and a test already shows `hiddenLinkCount` does not reach the MCP output). The Links section, its "No links yet." and `hasLinksToShow` use `hiddenLinkCount`, so a viewer with only a hidden blocker gets no section and an editor gets "No links yet." with no "+N". Fixtures updated: `task-link-service.test.ts`, `task-service.test.ts` (two sites), `server.test.ts` (the `loadTaskLinks` mock input; the MCP output fixtures at the other sites are unchanged on purpose, since they are the tool's output).
- Tests first (red, then green): `a hidden blocker counts in hiddenCount but not in hiddenLinkCount` (hidden blocker plus a visible related link gives `hiddenCount` 1, `hiddenLinkCount` 0), `a hidden related link and a hidden duplicate count in both`, and the existing full `links` expectation now has `hiddenLinkCount: 1`.
- New pure module `lib/task-links-ui.ts` with tests in `lib/task-links-ui.test.ts` (10 tests): `linkEnds` (source, target and kind for the related, original and duplicates groups), `countTaskLinks`, `hasLinksToShow` (including hidden blockers only and hidden links), `isHttpUrl`. The component imports them; the task page imports the two helpers from the lib file.
- `AddTaskLinkForm`: the `excluded` set is keyed on `existingTaskIds.join(",")`, so a parent re-render no longer reruns the search.
- External links render as `<a>` only when `isHttpUrl(link.url)` (`/^https?:\/\//iu`); otherwise plain text with the same label.
- Verification: `pnpm typecheck` and `pnpm lint:tokens` clean; `pnpm test` 200 files, 3677 tests passed. Biome on the touched files shows the same repo classes as before.
- Re-rendered at 1440 dark on a fresh local stack: Merged is `rgb(96, 165, 250)` on the task page pill, the row icon and the Board card icon; as a member, a task with only a private blocker shows "No links yet." and no "+N", and a task related to a private task shows "+1 in projects you can't open". Stack, volume and tab removed.

## Worth remembering (project map)

"Card links UI: `components/task/task-links.tsx` (Links section on panel and page), `components/task/task-link-indicators.tsx` (List/Board indicators and Links facet options); the Links filter lives in `lib/filters/task-filter.ts` (`linkFilter`); the List page loads `linkSummary` through `loadLinkSummaries`."
