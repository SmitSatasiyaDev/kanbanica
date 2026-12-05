# Task 7 report: card type and external ref on the task views

Base: e8e3640. Branch: wt-pm-task7. No migration (0046 stays the only one).

## What was built

- Type badge on List rows, Board cards, the inbox task panel header and the task page footer. A plain `task` shows nothing; the other five types show an icon with a tooltip.
- External ref chip (first 16 characters plus an ellipsis, full value in a tooltip) on List rows (hidden when the name cell is narrower than 28rem) and on Board cards.
- Type select and ref editor (set, copy, edit, clear) in the task panel and on the task page; Type select in the create-task modal.
- Type facet on List and Board (desktop popover and the mobile filters sheet), a Type chip row, persisted in the existing localStorage view prefs.
- List "Group by Type": group headers show the type badge and label, empty groups are hidden, drag between type groups changes the type, and the status-only header menu is hidden for type groups.
- Search matches the external ref on List and Board.
- Landing status: every web create default (create-task modal, List quick-add, group quick-add) uses `pickLandingStatus`, so a new task lands in Todo on the Full workflow template, not Plans. The board reopen target uses the same pick (Todo), unless it is CLOSED, then the first ACTIVE.
- Board done target now uses `pickDoneStatus` (a change from "the first CLOSED status").
- Sprint list layout fix: the wrapper floor went from `min-w-160` to `min-w-224`, so the list scrolls horizontally inside its card instead of squeezing the name column. At 1024 with the sidebar open the name column is about 261px (it was about 5px), with Assignee, Due date and Priority visible and Actions scrolled in.
- The List scroller uses the same 896px floor at `md` and up (name column about 261px at 1024 and 768).

## Exported interfaces

`lib/filters/task-filter.ts`
- `TaskFilterState.typeFilter?: string[]` (empty or missing means no filter; a task with no `type` counts as `task`).
- `FilterableTask.type?: string`, `FilterableTask.externalRef?: string | null`. Search also matches `externalRef`.

`lib/status-ui-picks.ts`
- `type UiPickStatus = { id: string; type: StatusType; role?: StatusRole | null; orderIndex?: number }`
- `landingStatusOf<T extends UiPickStatus>(statuses: readonly T[]): T | undefined`
- `doneStatusOf<T extends UiPickStatus>(statuses: readonly T[]): T | undefined`
- `reopenStatusOf<T extends UiPickStatus>(statuses: readonly T[]): T | undefined`

`components/task/task-type-badge.tsx`
- `TASK_TYPE_ICONS: Record<TaskType, PhosphorIcon>`
- `TASK_TYPE_COLOR: Record<TaskType, string>` (daisyUI text color classes)
- `TASK_TYPE_ACCENT: Record<TaskType, string>` (CSS color values, for borders)
- `TASK_TYPE_FILTER_OPTIONS`: `{ value, label, icon }[]` for `FacetFilter`
- `TaskTypeIcon({ type, className? })`
- `TaskTypeBadge({ type, showTask = false, withLabel = false, className })`: returns null for `task` unless `showTask`; icon only gets `role="img"`, an aria-label and a tooltip.

`components/task/task-type-select.tsx`
- `TaskTypeSelect({ value, onChange: (next: TaskType) => void, disabled?, epicDisabled = false, className? })`, `aria-label="Type"`.

`components/task/external-ref-chip.tsx`
- `ExternalRefChip({ value: string, className? })`

`components/task/task-external-ref.tsx`
- `TaskExternalRef({ value: string | null, canEdit: boolean, onSave: (next: string | null) => Promise<{ error?: string }>, className? })`. Uses `normalizeExternalRef` and `EXTERNAL_REF_INVALID_ERROR` from `lib/external-ref.ts`. Escape closes only the editor (window capture listener), not the panel.

`List` view prefs: `groupBy` accepts `"type"` in addition to the existing values. Board prefs gain the same Type facet.

## Verification

- `pnpm typecheck`: clean (run twice, the second time after formatting).
- `pnpm lint:tokens`: clean.
- `pnpm test` (once, at the end): 190 test files passed. New tests: `lib/status-ui-picks.test.ts`, and three cases in `lib/filters/task-filter.test.ts`.
- `biome check` on the touched files reports findings, but untouched files in the repo report the same classes (`noJsxPropsBind`, `useImportsFirst`, `noUnnecessaryConditions`), so it is not a clean gate here. I ran `biome format --write` on the six new files and fixed the import order in `create-task-modal.tsx`.
- Rendered with BrowserOS Neo on a Docker stack built from this worktree (compose project kanbanica-pm7, port 3961), seeded by SQL; the stack, its volume and network, the temp compose and seed files, and the tab group are removed.
  - Checked: List at 1440, 1024, 768, 390; Board at 1440 and 390 (including the mobile filters sheet); Sprint list at 1024; task page at 1440 and 390; inbox panel at 1440; dark mode everywhere, light mode on the Board at 1440.
  - Not rendered: light mode at widths other than 1440 for the Board; light mode on List, Sprint and the task page; Sprint list at 768 and 390; Board at 768; the Board reopen-into-Todo drag itself (covered by the `reopenStatusOf` unit tests only).
- Manual checks (brief Step 5): set each type from the panel and the badges update (a task shows none); filter Bug + Spike on List and Board; group List by Type; reload and prefs persist; create a task as Feature from the modal (DB: type feature, status Todo); set, copy ("Copied" toast), edit and clear a ref; `  GH-2000  ` saves trimmed as `GH-2000`; a ref with a newline shows the inline error; search by part of a ref on the Board; a View-only member sees the copy button only (no edit, no clear, no Add ref) and a disabled Type select.
- Keyboard focus: Tab reaches Copy, Edit and Clear ref with the base-content ring and offset; a mouse click shows no ring (`:focus-visible` false, box shadow none).
- No horizontal overflow at 390 or 768 on List, Board, the task page.

## Notes and concerns

- The remote build host offered mid-task was not used; all Docker work ran locally.
- The Board's done target changed from "first CLOSED" to `pickDoneStatus` (Done, not Cancelled, on the Full template). Behavior on lists without roles is unchanged.
- Epic (a muted green) is close to Feature in color, and the Epic option reads dim in dark mode; the icon differs, so it is distinguishable, but it is worth a look from Task 8 or a later pass.
- The ref chip is hidden in List rows whose name cell is under 28rem, to keep the title readable; the full value shows in the panel and on the task page. On the mobile card it stays visible.
- The task page shows the type badge only in the footer (the header has the Type select).
- Sprint rows have no type badge: out of scope for this task. The Sprint create path inherits the landing status through the modal; whether role data reaches Sprint's status list was not checked (the pick falls back to the first OPEN status without roles).
- The seeded user passwords were not recoverable in the session, so two extra seed users were added by sign-up for the render checks; they lived only in the removed stack.
- `.claude/memory/reference-project-map.md` could not be read: the folder `.claude/memory` is missing from this worktree. Proposed map line for the lead: "Card type and external ref UI: `components/task/task-type-badge.tsx`, `task-type-select.tsx`, `external-ref-chip.tsx`, `task-external-ref.tsx`; UI status picks in `lib/status-ui-picks.ts` (wraps `pickLandingStatus` / `pickDoneStatus`); Type filter lives in `lib/filters/task-filter.ts`."

## Fix round 1

Review ruling items, in the order they were sent. These replace the matching notes above (Epic color, the hidden ref chip, the unchecked Sprint status roles).

1. **Sprint create landed in Plans on a Full workflow list.** `getActiveSprintView` (`app/actions/sprint.ts`) now selects `listStatus.role` and `listStatus.listId` in all three status selects, and the Sprint `Status` interface (`components/sprint/sprint-list-view.tsx`) has `listId?: string | null` and `role?: StatusRole | null`. `CreateTaskModal` passes its `listId` to `landingStatusOf(statuses, listId)`, which now takes an optional second argument: only that list's statuses are considered; with no list id, no status carrying a list id, or no status in that list, every status is considered (the old behavior). The modal's form-reset effect does not depend on `listId`, so a list change can't wipe a half-typed title. New exported shape: `UiPickStatus.listId?: string | null` and `landingStatusOf<T>(statuses, listId?: string | null)`. Five new tests in `lib/status-ui-picks.test.ts` cover the pick (own list, no borrowing of another list's Todo role, no list ids, no list id given, list id with no match). The tests were written before the code but I did not run them red first.
2. **Ref chip at all widths.** `ExternalRefChip` is now `max-w-24` (truncated, full ref in the tooltip) below the 28rem name cell and `@md:max-w-full` above it, instead of hidden.
3. **896px floor on two more groups.** The List `PinnedSection` card now scrolls sideways (`overflow-x-auto overflow-y-hidden` in place of `overflow-hidden`) and its rows wrapper has `md:min-w-224`. The Sprint "No Status" rows sit in an `overflow-x-auto` wrapper with an inner `md:min-w-224` div (the rows are re-indented one level).
4. **Epic color (lead ruling, replaces the plan-mandated value).** Epic uses the fixed token `text-warning` (accent `var(--color-warning)`) instead of the accent-dependent `text-primary`; no other type uses warning (Feature is success, Bug error, Spike info). Measured from the rendered icon against the page background: dark 12.11:1 (`#fcd34d` on `#161a20`), light 3.19:1 (`#d97706` on `#ffffff`), both at least 3:1.
5. **Formatting and report.** `task-detail-page.tsx` is formatted with `biome format --write` (it only changed the lines I had touched). `FilterableTask.type` is `string`, corrected in the interface list above.
6. **No old ref flash.** `handleExternalRefSave` in `task-detail-panel.tsx` and `task-detail-page.tsx` now does `await load()` before returning, so the editor stays open until the refetch lands. Sampled every 30ms after Enter on the task page: `[editor]` then `EPIC-9`, never the old `EPIC-3`.

### Verification

- Typecheck clean; `pnpm lint:tokens` clean; `pnpm test` (once, at the end): 190 test files passed.
- Rendered with BrowserOS Neo on a fresh local Docker stack (compose project kanbanica-pm7f, port 3971, SQL seed with a Roadmap list on the Full workflow and a Support list whose Todo sorts first, both in an active sprint). The remote host was not used. Stack, volume, network, temp files and tab group are removed.
  - Sprint create (toolbar Create Task, Full workflow list): the modal's status pill reads "Todo", and the task is stored in list `l1` with status `l1-todo` (not Plans, and not Support's Todo). It appears in the Todo group.
  - Narrow ref chip at 1280 with the sidebar open: 96px for long refs (`LAUNCH-2026-Q4-T…`, `ops/runbook/2026…`), 48 to 60px for short ones; titles keep 97 to 145px.
  - Pinned rows at 1024 with the sidebar open: name cell 261px, the card scrolls 896 in 692.
  - Sprint "No Status" rows at 1024: name cell 261px, scrolls 896 in 734.
  - Epic on the Board in dark and light, next to a green Feature card.
- Not re-rendered: Sprint at 768 and 390, and light mode on List and Sprint (unchanged by this round).

### Concerns

- Light-mode Epic is 3.19:1, just over the 3:1 line; a darker light-theme warning token would give more margin but changes a shared token.
- Pinned titles are heavily truncated at 1024 when the ref is long (for example "Pinned: l…" with a 96px chip). That follows from the narrow-chip ruling plus the 261px name cell.
