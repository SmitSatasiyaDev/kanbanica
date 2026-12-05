# UI2 report: 0.12.0 final fix wave, round 2

Branch `wt-12fw2-ui` from `feat/pm-card-model` (39a26db). Checks, in a `node:26-bookworm-slim` container with its own node_modules volume: `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 206 files and 3758 tests passed (run on the final tree).

Render checks ran on a throwaway stack (postgres:16 and a Next dev server in `node:26-bookworm-slim`, seeded with one workspace, a project, a list with five statuses, a sprint, tasks numbered 7, 9 to 14 and 100 to 113, pull request links and task links). Dark and light, 1440, 1024 (sidebar open) and 390. The stack, volumes, network and my tab group are removed.

## Items

1. **Typecheck break.** `lib/task-duplicate-cue.ts` loses `TaskLinksWithHiddenOriginal` and takes `TaskLinksView`; `components/task/task-duplicate-line.tsx` uses `TaskLinksView` too. The test fixture has `hiddenDuplicateOf: false` and the "payload without the flag" test is gone. Checked: `tsc --noEmit` clean, the cue tests pass.
2. **Ref editor focus.** `components/task/task-external-ref.tsx`: an effect focuses the input when an inline error is set and saving has ended (the input is disabled while saving). Checked in the browser: saving a ref another task uses shows "Another task in this list already uses this ref." and `document.activeElement` is the enabled Ref input with `aria-invalid="true"`.
3. **Link picker.** `searchTasksForDependency` takes `alsoExcludeTaskIds` (default `[]`, de-duplicated, capped at 200) and adds `notInArray(task.id, ...)` to both the recent and the typed query before `limit`. `AddTaskLinkForm` passes the linked ids and no longer filters after the search. Three new tests in `app/actions/task-dependency-scope.test.ts` (typed query, recent list, none linked). Checked: with 12 linked tasks matching "Match" and one older unlinked match, the picker lists only "#113 Match free task" (before, the newest ten were the linked ones). The recent list omits linked tasks.
4. **Status-row options menu.** `components/list/list-statuses-settings.tsx` uses `DropdownMenu`. Escape from the inline edit calls a new `onEscape`, which sets a focus target; the Options button gets focus once the row is back. Checked with the keyboard: Enter on Options focuses "Edit", ArrowDown moves to "Move up", End to "Delete", Escape closes and returns focus to the Options button; Enter on "Edit" opens the form, and Escape there returns focus to Options. A mouse click opens the menu without moving focus. At 390 the menu is 192 wide, inside the viewport (165 to 357), no horizontal overflow.
   - **Primitive change (`components/ui/dropdown-menu.tsx`).** The existing "focus the first item on open" effect never worked: the content mounts a render after `open`, its Portal one more, and it is `visibility: hidden` until positioned. Focus now moves once the content is visible, retrying for a few frames, and only when the menu was opened from the keyboard (a click with `detail` 0). A mouse open keeps the focus where it was, so no first item is highlighted for pointer users anywhere. Sub-menus are untouched.
5. **Unnamed comboboxes.** The edit form's type select has `aria-label="Status type"`. `StatusChoiceField` gives the label an id and the trigger `aria-labelledby`. The accessibility tree now reads `combobox "Status type"` and `combobox "STATUSES"`.
6. **Tooltip Escape.** Cause: the List's window listener runs `activeElement.blur()` on every Escape. `components/ui/tooltip.tsx` now stops the Escape it handles (the listener exists only while the tooltip is open), so Escape closes the tooltip and stops there. Checked in the List: Tab to the Bug icon and to "2 pull requests, best is open", tooltip opens, Escape closes it, focus stays on the indicator (before the fix: focus on `body`).
7. **Contrast.** Text is `text-base-content` on the tinted background in: the task page Status chip (desktop and mobile, `task-detail-page.tsx`), the Board column count chips (`board-view.tsx`) and the Sprint Board column count chips (`sprint-list-view.tsx`, same pattern). Measured (text against the composited background):

   | | dark | light |
   |---|---|---|
   | Gray "Todo" Status chip, desktop | 10.39 | 17.02 |
   | Gray "Todo" Status chip, 390 | 12.70 | 17.02 |
   | Board count chips (5 columns) | 12.07 to 13.82 | 13.99 to 15.42 |
   | Sprint Board count chips | 12.07 to 13.82 | 13.99 to 15.42 |

   Not changed: the same colored-text pill pattern in My Tasks (`my-tasks-view.tsx`), the Agents task row (`agent-task-row.tsx`) and the closed Sprint view. They are outside the named surfaces.
8. **Sprint list scroller.** One `@container overflow-x-auto` wrapper with the `md:min-w-224` floor holds every status group and the No Status group; the per-group scrollers are gone. Group headers are `md:sticky md:left-0 md:w-[100cqw]`. The column header row is `hidden md:flex`, because below `md` the rows are the card layout (before, each group kept a 896px floor at every width). Checked at 1024 with the sidebar open: one scroller (734 visible, 896 scroll width); at `scrollLeft` 162 all five headers stay at offset 0 and 734 wide. At 1440 no scroller, headers 1150 wide. At 390 no scroller, headers 364 wide, no horizontal page overflow. Type, ref and link indicators are not added to Sprint rows.
9. **Number column.** `components/task/task-list-row.tsx`: `min-w-11` on the number cell. Measured at 1440: the number cell is 44px for #7, #9, #10, #11, #12, #13, #14 and #100, and every title starts at x=426.
10. **Long ref in the properties card.** In the `row` layout the value is `truncate` with `title={value}`; under a title it still wraps. A 46-character ref at 1440 fits (470px); at 1024 it is 118px with an ellipsis, at 390 124px with an ellipsis, one line (24 to 26px high), `title` holds all 46 characters. Copy ref still copies the stored value.

## Follow-up: remaining status pills

The colored-text status pill in `components/my-tasks/my-tasks-view.tsx`, `components/agents/agent-task-row.tsx` and `components/sprint/closed-sprint-view.tsx` now sets its text in `text-base-content` on the same tinted background; the colored dot stays. Rendered on a fresh throwaway stack (My Tasks, the Agents page with a named agent holding open tasks, a closed sprint with all seven statuses), 1440, text against the composited background, "before" being the old status-colored text on the same pill:

| Pill (status) | before dark | after dark | before light | after light |
|---|---|---|---|---|
| Todo (gray) | 4.86 | 10.99 | 2.35 | 17.47 |
| In Progress | 3.50 | 11.49 | 3.30 | 16.95 |
| In Review | 5.70 | 10.91 | 2.00 | 17.57 |
| Waiting on You | 3.30 | 11.66 | 3.53 | 16.83 |
| Blocked | 3.55 | 11.91 | 3.32 | 16.64 |
| Done (closed sprint) | 5.37 | 10.91 | 2.11 | 17.46 |
| Cancelled (closed sprint) | 2.71 | 11.68 | 4.31 | 16.84 |

The Agents page shows Todo, In Progress, In Review and Blocked, My Tasks the five open statuses; every shown pill is listed above with the same values on all three pages. At 1024 and 390 none of the three pages has horizontal overflow and no pill text is clipped. A few "Waiting on You" pills wrap to two lines in the narrowest cells at 1024 and 390; that wrapping is unchanged by this fix. Not changed: the closed Sprint tag pills (`tag.color` text on a tint), which are tags, not status or count pills.

## Follow-up 2

`feat/pm-card-model` (82f4186) merged first (fast-forward). Rendered on a fresh throwaway stack at 1440.

1. **Options stays visible while its menu is open.** The Options container in `components/list/list-statuses-settings.tsx` also has `sm:has-[[aria-expanded=true]]:opacity-100`. Checked with the keyboard: container opacity is 0 when idle, 1 with the menu open and focus on "Edit" inside it, 1 after Escape with focus back on the Options button.
2. **Tooltip Escape.** `components/ui/tooltip.tsx` closes the tooltip on every Escape and calls `stopPropagation` only when `triggerRef.current?.contains(document.activeElement)`. Checked: with a tooltip open from the mouse side and focus on a row elsewhere, Escape closes the tooltip and the List's own Escape still runs (focus leaves the row, active element `body`). With the keyboard on the Bug indicator, Escape closes the tooltip and focus stays on the indicator. (The browser tool's hover does not open a tooltip, so the mouse-parked state was set up by dispatching `mouseover` on the indicator; the tooltip then read "Bug" and `aria-describedby` was set.)
3. **Group-header pills.** Text is `text-base-content` in `list-view.tsx` and `sprint-list-view.tsx`; the dot, tinted background and border tint stay. Same values on both views (text against the composited background; before = old status-colored text):

   | Status | before dark | after dark | before light | after light |
   |---|---|---|---|---|
   | Todo | 5.02 | 11.37 | 2.41 | 17.89 |
   | In Progress | 3.62 | 11.86 | 3.39 | 17.40 |
   | In Review | 5.97 | 11.43 | 2.03 | 17.86 |
   | Waiting on You | 3.39 | 11.97 | 3.63 | 17.32 |
   | Blocked | 3.60 | 12.09 | 3.44 | 17.25 |
   | Done | 5.63 | 11.44 | 2.15 | 17.77 |

Checks: `pnpm typecheck` and `pnpm lint:tokens` clean, `pnpm test` 206 files and 3762 tests passed.

## Files outside `components/**`

Items 7 and 10 needed `app/(app)/[workspaceId]/task/[taskId]/_components/task-detail-page.tsx` and `app/(app)/[workspaceId]/[spaceId]/list/[listId]/_components/board-view.tsx` (class changes only). Item 3 touched `app/actions/task-dependency.ts` and its test as the brief allows.

## Notes

- To render the stack I added `allowedDevOrigins: ["127.0.0.1"]` to `next.config.mjs` and reverted it; it is not in the commit.
- `biome check --write` rewrote inline `type` imports in several files; I reverted those hunks by hand. The repo's biome run reports many existing findings on these files; I did not touch them.
- No P0 or P1 tells added (no new color, gradient, icon or label; the changes use existing tokens).
