# Task 10 report: epics and card key on task views (UI)

Branch `wt-14-task10`, based on `3a6a27d` (`feat/pm-integrations`). No push.

## Result

- A task's epic shows and edits on the web within each viewer's access: Epic picker on the task page and panel, "Epic tasks" with a progress bar on an epic, an epic chip on List rows and Board cards, an Epic facet on List and Board, and the card key chip (`KAN-7`, copies with "Copied").
- Tests (Docker on the remote build host): `lib/filters/task-filter.test.ts` (12, the two new ones `epicFilter matches ids and none` and `no epicFilter changes nothing` were seen failing first) and `lib/epics-ui.test.ts` (14) pass. Full run: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 251 files passed (7 skipped), 4730 tests passed (15 skipped).
- Rendered in BrowserOS Neo on a throwaway stack (postgres 16 plus `next dev`), dark and light, at 1440, 1024 (with sidebar) and 390, as owner, as a View-only member and with an epic in a project the viewer can't open. Stack, tunnel and tab group are removed.

## Interfaces (for Task 11 and later)

`components/task/epic-picker.tsx`
```ts
EpicPicker({ workspaceId, value: EpicRef | null, onChange(epic: EpicRef | null): void | Promise<void>, disabled?, className? })
```
A `Popover` with a search field (`searchEpicsAction`, 200 ms debounce), the epics the person can open, and one extra row: "Remove from epic" while a value is set, "No epic" while none is. `disabled` shows the epic as a link (`EpicChip` with `href`) or "No epic". The caller saves and shows errors (the task page and panel call `updateTask(..., { epicId })` and `toast.error(res.error)`).

`components/task/epic-chip.tsx`: `EpicChip({ epic, href?, className? })`. Epic icon in its type color, `#12 Title` in the text color, title cut to 24 characters, whole in the tooltip, accessible name `Epic #12 Title`. Without `href` it is a focusable `role="img"` (a row keeps opening its own task); with `href` it is a link.

`components/task/epic-tasks.tsx`: `EpicTasks({ workspaceId, members, progress, totalMembers?, hideHeader? })`. Progress bar, one Links-style row per member with `StatusPill`, "Showing 200 of N" when `totalMembers` is above the list, "+N in projects you can't open", and an empty line.

`components/task/card-key-chip.tsx`: `CardKeyChip({ value, className? })`.

`lib/epics-ui.ts` (pure): `epicChipLabel`, `epicFullLabel`, `epicProgressPercent`, `epicProgressText`, `epicHiddenText`, `epicShowingText`, `hasEpicTasks`, `epicFacetOptions`.

`lib/filters/task-filter.ts`: `NO_EPIC_FILTER_VALUE = "none"`, `TaskFilterState.epicFilter?: string[]`, `FilterableTask.epicId?: string | null`.

`StatusPill` is now exported from `components/task/task-links.tsx` (one word added).

`getTaskDetail` (web action, `app/actions/task.ts`) now also returns `cardKeyPrefix: string | null`.

## Decisions and deviations

- Card key source: the brief lists `workspace.cardKeyPrefix` in the List loader. Rows and cards show no key (plan Ruling 20 puts the chip on the task detail only), so the loader does not read it. `getTaskDetail` reads it with one select after `loadTaskDetail` returns, so no service select moves and the panel and the page share one source.
- Epic data is serialized only from `loadEpicSummaries`. The List loader selects `task.epicId` to look the epic up, then drops it: each card carries `epic: EpicRef | null` and `epicId: epic?.id ?? null`. A trashed, non-epic or hidden epic reads as none. The loader call comes after every existing select and costs nothing when no card has an epic. The loader passes the viewer's accessible projects plus the project being shown (as the link summaries do).
- Detail uses `epic`, `epicProgress`, `epicMembers` and `epicTotalMembers` from `loadTaskDetail`, never `task.epicId`.
- The epic chip uses the Epic type color token (`text-warning`, the 0.12.0 convention) rather than the plan's `text-primary`, so Epic stays apart from the workspace accent. Text is in the text color.
- List rows show the chip only from 28rem of name cell (`@md`), the same rule as the ref chip, and it gives way to the title (`shrink-[5]`). At 1024 with the sidebar the chip is therefore hidden on List rows; Board cards, the mobile cards and the detail show it.
- The Epic facet hides when no card on the page has an epic (same rule as the custom field controls). A saved pick for an epic no card shows now is ignored until cleared, instead of hiding every card. Persisted in the List and Board view prefs as `epicFilter` (old prefs without it still load).
- "Remove from epic" is the picker's first row while an epic is set (the copy list has the string; rows have no remove button because a viewer of the epic may lack Edit on a member's project).
- The picker is hidden for a subtask, for an epic, and for a viewer when there is no epic to show.
- The detail page shows the key chip above the title (desktop and mobile) and plain text in the footer; the panel shows it in the header in place of `#N`.
- `TaskDeepLink` has no importer; the panel is reached from the Inbox, which is where it was rendered.

## Rendered checks

- Two cards put into an epic from the picker; chips update on the page after the save; the epic's page shows both with `0 of 2 closed`, then `1 of 2 closed`.
- Epic moved to the Trash (SQL `deleted_at`): chips and the facet entry disappear on reload. Restored: they return.
- View-only member in a private project: `+1 in projects you can't open`, no `#5` chip on a card whose epic sits in another private project, `#5` absent from the Epic facet, the epic shown as a link with no picker, no Epic row when the epic is hidden.
- The key chip copies `KAN-3` and shows "Copied". No ring after a mouse click; a 2 px ring on keyboard focus.
- 1440, 1024 and 390, dark and light: no horizontal overflow (scrollWidth equals clientWidth on the list, task page and mobile properties). Not rendered: the Board at 390, the Calendar, Sprint and My Tasks views (they do not take the epic field), the Epic facet in the 390 filter sheet (same `FacetOptionList` as the other facets, not opened).

## Hot-file hunks (merge order)

- `app/actions/task.ts`: `workspace` import, one select and one field in `getTaskDetail`.
- `list-view.tsx`, `board-view.tsx`: type fields, `epicFilter` state, prefs, memo, filter args, toolbar entries (desktop, combined, sheet, chips).
- `task-detail-panel.tsx`, `task-detail-page.tsx`: imports, destructure, `handleEpicChange`, picker row, `EpicTasks`, key chip. The page also adds the `epicTasks` accordion item and its auto-open rule.

## Concerns

- Biome: new files carry only the repo's `noJsxPropsBind` noise (inline handlers). Existing format findings in `app/actions/task.ts` (two hunks outside mine) are left alone.
- `epic-picker.tsx` swallows a failed search with one inline line ("Couldn't load epics. Close this list and try again."); there is no retry button.
- The list page selects `task.epicId` raw for the lookup; any later change there must keep it from reaching the client.

## Worth remembering (project map lines for the lead)

- `components/task/epic-picker.tsx`, `epic-chip.tsx`, `epic-tasks.tsx`, `card-key-chip.tsx`: epic UI. Epic data on a card comes only from `loadEpicSummaries` (List loader) or `loadTaskDetail` (`epic`, `epicProgress`, `epicMembers`); never ship `task.epicId`.
- `lib/epics-ui.ts`: pure epic text and Epic facet options. `lib/filters/task-filter.ts` `epicFilter` (`"none"` = no epic).
- Cleanup duty: a new view that lists tasks takes `epic` from the same loader call and drops the raw id; a new filter surface offers only epics present on its cards.
