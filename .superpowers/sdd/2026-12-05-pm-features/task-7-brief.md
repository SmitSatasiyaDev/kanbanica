### Task 7 (UI): Type and ref on task views, Type filter, group by Type

**Files:**
- Create: `components/task/task-type-badge.tsx`, `components/task/task-type-select.tsx`, `components/task/task-external-ref.tsx`, `components/task/external-ref-chip.tsx`
- Modify: `components/task/task-detail-panel.tsx`, `app/(app)/[workspaceId]/task/[taskId]/_components/task-detail-page.tsx`
- Modify: `components/task/create-task-modal.tsx`
- Modify: `app/(app)/[workspaceId]/[spaceId]/list/[listId]/page.tsx` (select `type`, `externalRef`), `.../_components/list-view.tsx`, `.../_components/board-view.tsx`, `components/task/task-list-row.tsx`
- Modify: `lib/filters/task-filter.ts`, `lib/filters/task-filter.test.ts`

**Interfaces:**
- Consumes: `TASK_TYPES`, `TASK_TYPE_LABELS`, `TaskType` (Task 1); `createTask` / `updateTask` web actions with `type` and `externalRef` (Task 3); the detail payload's `task.type` / `task.externalRef` (full row).
- Produces:
  - `TaskTypeBadge({ type, showTask = false, withLabel = false, className })`: the Phosphor icon in the type's token color (Global Constraints), size 3.5. Returns null for `task` unless `showTask`. A `Tooltip` with the label when `!withLabel`.
  - `TaskTypeSelect({ value, onChange, disabled })`: a `Select` listing the six types with icon and label. Used in the detail Status/Priority row (label "Type") and in the create-task modal (default `task`).
  - `TaskExternalRef({ value, canEdit, onSave: (next: string | null) => Promise<{ error?: string }> })`:
    - Label "Ref", the value in `font-mono text-sm`, a copy button (tooltip "Copy ref", `navigator.clipboard`, toast "Copied").
    - With Edit: a pencil (tooltip "Edit ref") opening an inline `Input` (Enter saves, Escape cancels, trimmed, client-side `normalizeExternalRef` with the same error text) and an X (tooltip "Clear ref").
    - Errors from `onSave` toast.
    - When `value` is null and `canEdit`: a muted "Add ref" ghost button. When null and not `canEdit`: nothing.
  - `ExternalRefChip({ value })`: `rounded-md bg-base-200 px-1.5 text-2xs font-mono text-base-content/60`, the first 16 characters plus "…" when longer, the full value in a `Tooltip`.
  - Detail panel and page:
    - `TaskTypeSelect` next to Priority, saving through `updateTask(..., { type })` and toasting `res.error`.
    - `TaskExternalRef` under the title row.
    - The header shows `TaskTypeBadge withLabel` before `#number` when the type is not `task`.
  - List rows and Board cards: `TaskTypeBadge` before the title. `ExternalRefChip` after the existing meta badges, when set.
  - `TaskFilterState` gains `typeFilter?: string[]`. `FilterableTask` gains `type?: string` and `externalRef?: string | null`. `matchesTaskFilters`:
    - A non-empty `typeFilter` keeps tasks whose `type ?? "task"` is in it.
    - The search query also matches a case-insensitive substring of `externalRef`.
  - List view:
    - A "Type" `FacetFilter` (and an entry in `CombinedFacetFilter`) beside Priority.
    - Filter chips for each type.
    - `groupBy` gains `"type"`: one group per type in `TASK_TYPES` order, empty groups hidden, header `TaskTypeBadge showTask withLabel` plus count.
    - `typeFilter` persisted in the view prefs.
  - Board view: the same "Type" facet and chips, persisted.
- [ ] **Step 1: Write the failing tests.** `task-filter.test.ts`:
  - `"typeFilter keeps matching types and treats a missing type as task"`.
  - `"search matches the external ref"`.
  - `"no typeFilter changes nothing"`.
- [ ] **Step 2: Run to see them fail.** Run in Docker: `pnpm vitest run lib/filters/task-filter.test.ts`. Expected: FAIL.
- [ ] **Step 3: Build** the components, then the detail panel and page, the create modal, the loader, rows and cards, filters and group-by.
- [ ] **Step 4: Static checks.** Run in Docker: `pnpm typecheck && pnpm lint:tokens && pnpm exec biome check <touched files> && pnpm test`. Expected: PASS.
- [ ] **Step 5: Manual check** (BrowserOS neo, local instance):
  - Set each type from the panel. The List row and Board card badges update live, and `task` shows none.
  - Filter by Bug + Spike. Group the List view by Type. Reload, and the prefs persist.
  - Create a task as Feature from the modal.
  - Set, copy, edit and clear a ref; a ref with a newline shows the error. Search by part of a ref.
  - A View-only member sees no edit controls.
  - Dark mode, narrow width.
- [ ] **Step 6: Commit** `feat(tasks): card type and ref on task views with a Type filter`.

**Acceptance:** feature 1 and the ref part of feature 7 are visible and editable on the web, filterable, and match MCP.

---

