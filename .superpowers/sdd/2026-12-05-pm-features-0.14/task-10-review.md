**Task 10 review (commit 29fc7b3, based on 3a6a27d)**

**Spec compliance: ✅ with one gap.**
- All four components exist with the interfaces in the brief (`EpicPicker`, `EpicChip`, `EpicTasks`, `CardKeyChip`).
- `FilterableTask.epicId`, `TaskFilterState.epicFilter` and `"none"` match the brief. The two new filter tests are there, and the filter is persisted in the List and Board prefs.
- The panel, task page, List loader, rows, cards and Epic facet are all wired.
- Membership changes go through `updateTask` with `epicId`. In the service that means `checkEpicChange` (Edit on the member's project, View on the epic's), then `writeEpicChange`, which refreshes the workspace for both tasks.
- The gap: a viewer who can open a task but not its epic still receives that epic's raw id in the `getTaskDetail` result (Important 1). It misses the brief's "no raw epicId reaches the client" check.
- Declared deviations, all acceptable:
  - The List loader skips the card key prefix. Ruling 20 puts the key chip on the task detail only, and `getTaskDetail` reads it.
  - The epic chip uses the Epic type color (`text-warning`) instead of `text-primary`.

**Strengths**
- The List loader keeps the raw `epicId` server-side. It selects `epicId`, calls `loadEpicSummaries` once (after every existing select, and no query when no card has an epic), then strips it.
  - Cards carry only `epic: EpicRef | null` and `epicId: epic?.id ?? null`. A trashed, non-epic or hidden epic reads as none (`page.tsx` 1092-1129 and 377-380).
  - `EpicRef` is exactly `{ id, seqNumber, title }`, so no extra column rides along.
- The Epic facet options come only from `task.epic` on the cards, so a hidden epic can't appear as an option or a chip label. Stale picks are filtered through `activeEpicFilter` at use time.
- Picker search goes through `searchEpicsAction` and `searchEpics`, which check workspace use, the actor's accessible projects, `type = 'epic'`, top-level, not archived, `notDeleted()`, and escape LIKE characters.
- The picker is hidden for subtasks, epics, and viewers with nothing to see. The task detail's epic comes from `loadTaskEpic`.
- The key prefix is read in the web action after `loadTaskDetail`, so no existing select moves. `getTaskDetail` only gained a trailing select. The rows, `TaskTypeBadge`/`INDICATOR_FOCUS_RING` chips and the 28rem rule follow the existing `ExternalRefChip` pattern.
- Focus rings use `ring-base-content`, chip text uses `text-base-content`, and `/60` is used only for muted text. Hooks sit before the early return in `EpicPicker`.

**Critical**
- None.

**Important**
1. `app/actions/task.ts` (`getTaskDetail`, about line 205): `loadTaskDetail` returns `task: t`, the full `select()` row (`lib/services/task-service.ts` 678-682 and 967). `getTaskDetail` spreads it to the browser, so `data.task.epicId` is the raw id of an epic in a project the viewer can't open.
   - Scenario: a View-only member opens a card whose epic is in a private project. The server action JSON carries that epic's UUID, although `epic` is correctly null. That breaks "never ship `task.epicId`" (Task 5 interface note, Task 10 report) and the brief's check on server action results.
   - MCP `get_task` picks fields, so only the web action leaks.
   - Fix: in `getTaskDetail`, strip it with `const { epicId: _raw, ...taskRest } = detail.task` and return `{ ...rest, task: taskRest, ... }`.
   - Add a test that `getTaskDetail(...).task` has no `epicId`. The page-loader strip has no test either. Extract a small pure helper such as `epicForCard(rawId, summaries)` and test it.

**Minor**
1. `list-view.tsx` and `board-view.tsx`, `activeEpicFilter` (diff 788-791 and 275-278): `epicOptions` always contains `"none"`, so a saved `["none"]` stays active when the facet is hidden (no card has an epic). The `No epic` chip then lingers, the filter count includes it, and in List `hasActiveFilter` hides empty groups. Fix: `if (!hasEpics) return []` inside the memo.
2. Same files, persist effect: it saves raw `epicFilter`, not `activeEpicFilter`. Stale ids stay in localStorage until a toggle replaces them. They never reach the server or the UI. Persist the active value if you want the brief's "sanitized when persisted" to hold literally. Load already keeps only strings.
3. `components/task/epic-picker.tsx` (trigger button class): `focus-visible:border-ring focus-visible:ring-ring/20`. It is a hand-rolled button outside `components/ui/`, and CLAUDE.md says to use `ring-base-content` plus the offset there (`ring-ring` is below 3:1). Fix: swap to the `INDICATOR_FOCUS_RING`-style classes.
4. `components/task/epic-chip.tsx`: `cn(CHIP_CLASS, …, INDICATOR_FOCUS_RING, className)`. `INDICATOR_FOCUS_RING` includes `rounded-sm`, which wins over `rounded-md` in `CHIP_CLASS`, so the chip renders `rounded-sm` unlike `ExternalRefChip`. Fix: put `CHIP_CLASS` after the ring constant, or drop `rounded-sm`. The ui-reviewer should confirm the look.
5. `page.tsx` (diff 1092-1100): `loadEpicSummaries` runs as its own sequential await after the `Promise.all` (agents, links). It only needs `tasks`, so it can join that `Promise.all` and save a round trip on pages with epics. It still runs after every existing select.
6. `app/actions/task.ts` repeats the `workspace.cardKeyPrefix` select that `getTask` in `task-service.ts` (1096-1104) already has. A shared `loadCardKeyPrefix(workspaceId)` helper would do. Not blocking.
7. `components/task/card-key-chip.tsx` uses `min-h-7`. On mobile that is under 44 px, while the picker uses `h-11 sm:h-7`. Judge it with the ui-reviewer.
8. A failed epic search shows only "Couldn't load epics. Close this list and try again." with no retry. The writer already noted this.

**⚠️ Cannot verify from diff**
- The Docker test, typecheck and `lint:tokens` results, and every rendered check (dark mode, 390 px, View-only member, trash and restore). I did not run anything.
- `@container` on the List row name cell for `@md`. I assumed it from `ExternalRefChip`, which uses the same rule.
- The "shared scroller" convention. I found no doc defining it. `EpicPickerList` uses the same `ComboboxOptions static` plus `max-h` pattern as `task-dependencies.tsx` and `csv-column-picker.tsx`.
- Whether the focusable epic chip inside a draggable Board card interferes with dnd-kit keyboard handling.
- `updateTaskCore` calls `refreshWorkspace` for the card on every path. I traced it only through `writeEpicChange`, which covers the epics.

**Verdict: Needs fixes.** Fix Important 1 and add its test. Minors 1, 3 and 4 are cheap to do in the same round.

Skills used: none matched. Files read: `.superpowers/sdd/2026-12-05-pm-features-0.14/review-3a6a27d..29fc7b3.diff` and the worktree `.claude/worktrees/agent-a7de15c58c74386ee` (`page.tsx`, `lib/services/epic-service.ts`, `lib/services/task-service.ts`, `app/actions/task.ts`, `app/actions/epic.ts`, `components/filters/facet-filter.tsx`).

**Worth remembering:** saved the note `.claude/agent-memory/anthology-reviewer/project-detail-payload-ships-hidden-epic-pointer.md`. It records that web actions returning a full task row now carry `epicId`. It is git-ignored, so it needs `git add -f`. Delete it if Important 1 is fixed and you don't want the reminder. No background commands remain running.