### Task 10 (UI): Epics and card key

**Files:**
- Create: `components/task/epic-picker.tsx`, `components/task/epic-chip.tsx`, `components/task/epic-tasks.tsx`, `components/task/card-key-chip.tsx`.
- Modify: `components/task/task-detail-panel.tsx`, `app/(app)/[workspaceId]/task/[taskId]/_components/task-detail-page.tsx`, the List page loader (`loadEpicSummaries(epicIds, accessibleSpaceIds)` after every existing load; `workspace.cardKeyPrefix`), `list-view.tsx`, `board-view.tsx`, `components/task/task-list-row.tsx`, `lib/filters/task-filter.ts` (+ test).

**Interfaces:**
- Consumes: Task 5 (`EpicRef`, `searchEpicsAction`, the `updateTask` web action with `epicId`, detail `epic` / `epicProgress` / `epicMembers`).
- Produces:
  - `EpicPicker({ workspaceId, value: EpicRef | null, onChange(epic: EpicRef | null), disabled })`: a `Popover` with a search `Input` and results, plus "No epic". Task 11 reuses it.
  - `EpicChip({ epic })`.
  - `EpicTasks({ workspaceId, members, progress })`: rows like the 0.12.0 Links rows, a `progress` bar (`closed / total`), and the hidden-count line.
  - `CardKeyChip({ value })`: monospace, copies with toast "Copied".
- `FilterableTask` gains `epicId?: string | null`. `TaskFilterState` gains `epicFilter?: string[]`, where `"none"` matches `null`. The filter is persisted in the view prefs.

- [ ] **Step 1: Write the failing tests.** `task-filter.test.ts`: `"epicFilter matches ids and none"`, `"no epicFilter changes nothing"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/filters/task-filter.test.ts`. Expected: FAIL.
- [ ] **Step 3: Build** the components, then the detail panel and page, then the loader, rows and cards, then the facet.
- [ ] **Step 4: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo):
  - Put two cards in an epic from the panel; the chips show live.
  - The epic's detail shows the progress bar.
  - Trash the epic: the chips disappear. Restore it: they return.
  - A member in a private project shows "+1 in projects you can't open".
  - The key chip copies `KAN-7`.
  - Dark mode, narrow width.
- [ ] **Step 6: Commit** `feat(tasks): epics and card keys on task views`.

**Acceptance:** feature 16 is visible and editable on the web within each viewer's access.

---

