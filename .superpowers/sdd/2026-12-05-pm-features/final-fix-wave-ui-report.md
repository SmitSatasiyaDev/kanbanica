# 0.12.0 final fix wave: UI report

Branch `wt-12fw-ui` from `feat/pm-card-model` (03736b2). All 17 UI items are done. Rendered on a throwaway stack (postgres:16 + node:26-bookworm-slim dev server) in BrowserOS Neo: dark and light, 1440, 1024 with the sidebar open, and 390. The stack, the network and my tab group are removed.

Checks (in a container): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 204 files / 3699 tests passed.

## Needs another part (not done here)
- **BE: `hiddenDuplicateOf`.** Item 14 asks for "Duplicate of a task in a project you can't open" when the original is hidden. `TaskLinksView` can't tell a hidden `duplicate_of` from a hidden related link (`hiddenLinkCount` counts both). The UI is built and tested for it: `lib/task-duplicate-cue.ts` reads an optional `hiddenDuplicateOf?: boolean` on the links payload. BE must add `hiddenDuplicateOf: boolean` to `TaskLinksView` in `lib/services/task-link-service.ts` (true when this task has a `duplicate_of` row whose target is in a project the viewer can't open). Until then the hidden line never shows (a visible original works). Not rendered: I couldn't produce the hidden case.
- **Ruling text vs fact (item 2).** The ruling says "Another task in this workspace already uses this ref." Refs are unique per list (`task_list_external_ref_unique` on `(list_id, external_ref)`; the server text says "in this list"). I used "Another task in this list already uses this ref." so the message is true. If the lead wants "workspace", change `REF_TAKEN_TEXT` in `lib/external-ref-ui.ts` and fix the matching test. DOCS should quote whichever is final.

## New UI-only lib files (all with tests)
- `lib/external-ref-ui.ts` (+ test): `resolveRefDraft`, `refErrorText`, the two plain texts.
- `lib/status-settings-ui.ts` (+ test): `roleBadgeText`, `templateShortLabel`.
- `lib/swatch-names.ts` (+ test): `swatchLabel`.
- `lib/task-duplicate-cue.ts` (+ test): `duplicateCue`.
- New component `components/task/task-duplicate-line.tsx`.
No `lib/**` file that BE owns, `app/actions/**` or the list `page.tsx` was edited.

## Per item

1. **TaskExternalRef lock.** `save` is try/catch/finally: `setSaving(false)` in finally, toast on a throw ("Couldn't save the ref. Check your connection and try again."). Both `handleExternalRefSave` copies (panel, page) catch a `load()` failure after a successful save and return success. Checked: the editor never stays disabled; the failing-network path itself is code-only (not forced in the browser).
2. **Ref editor wording.** Empty draft = Clear (no ref: nothing). Invalid: "Enter a ref of up to 200 characters, or use Clear."; taken: see "Needs another part". Both inline under the field, input in the error state (`aria-invalid`, red border, `role="alert"`, `aria-describedby`). Edit mode has a visible "Clear" text button when a ref is saved. Clearing (button, or empty save) shows `toastWithUndo("Ref cleared")`; undo restores the ref. Escape cancels from anywhere inside the editor (listener checks the editor root contains focus). Checked: duplicate ref shows the inline text; Escape from the Save button closes the editor and keeps the page open; clear + Undo restored the ref; empty save cleared it.
3. **Sprint create modal.** `createStatuses` = statuses whose `listId` is `createListId || listId`, else all. Not rendered (no sprint seeded); typecheck only.
4. **Sticky group headers.** `PinnedSection` and `StatusGroup` headers: `md:sticky md:left-0 md:w-[100cqw]`, inside the item 5 scroller (a size container), so the header is as wide as the visible part and stays at the left edge. Measured at 1024 with the scroller at `scrollLeft=200`: all five headers (Pinned, Todo, In Progress, Waiting on You, Done) at left offset 0. The pinned card is `overflow-clip` (not `overflow-hidden`, which stopped the header from sticking; found and fixed in the render check). The Sprint group header is already outside its `overflow-x-auto` wrapper, so it never scrolls away; I left it unchanged (no dead classes).
5. **One scroller.** `list-view.tsx`: the pinned card and all groups sit in one `@container overflow-x-auto` wrapper with an inner `md:min-w-224` (896px floor kept). The per-group `overflow-x-auto` wrappers are gone. Measured at 1024: one scroller (clientWidth 694, scrollWidth 896); every row's right edge is at the same offset after scrolling (Actions column moves with all groups). No page overflow at 390 (scrollWidth 390).
6. **Ref chip.** Hidden under 28rem on every desktop row (`hidden @md:inline-block`); chip is `min-w-0 shrink truncate` so it ends in an ellipsis, never a hard clip. Seen at 1440: "PLATFORM-I…". At 1024 the chip is hidden on every row.
7. **create-task-modal.** Fallback after the manage-statuses dialog is `landingStatusOf(updated, listId)?.id ?? updated[0]?.id ?? ""`. Typecheck only.
8. **handleTypeChange (both copies).** `pendingType` state shows the picked type until the refetch returns; try/catch/finally; error toast and snap-back only on failure. Checked in the panel: the trigger read "Bug" at every one of 8 samples after the pick.
9. **Contrast.** Approach: icon keeps the type or state color, every text goes to the text color. `TaskTypeBadge withLabel` label, PR counts, the read-only PR pill and the state-select items use `text-base-content` (pill keeps a colored border and gets a colored dot); the Type select items keep a colored icon and a normal label. `PR_STATE_TEXT` became `PR_STATE_ICON` so nobody sets text from it. Measured on the rendered page (forest theme; computed color over the composited background):

   | | dark | light |
   |---|---|---|
   | PR count text (open, merged, draft) | 12.88 | 18.87 |
   | Group header type label (Task, Feature, Bug, Spike, Epic) | base-content | 18.87 |
   | Linked-tasks count text | 5.63 | 4.94 |
   | Icon: Epic (warning) | 10.02 | 3.19 |
   | Icon: Feature / PR open (success) | 8.29 | 3.30 |
   | Icon: Bug (error) | 5.22 | 4.83 |
   | Icon: Spike / PR merged (info) | 5.68 | 5.17 |
   | Icon: Chore, draft (muted) | 5.63 | 4.94 |

   All text >= 4.5, all icons >= 3. Merged on 03736b2 (`text-info`) is fine as an icon in both themes (5.68 dark, 5.17 light) and its text is now base-content, so the earlier 2.31:1 case is gone. Only forest was measured; other themes weren't.
10. **Links row names and targets.** Remove buttons: "Remove link to #8 Show saved filters in the toolbar", "Remove link to Bulk edit toolbar" (external rows use title, else label). PR state select: "Pull request state for northwind/web#440". At 390: Remove 36x36, PR-state select 76x36, "Link a task" 93x36, "Add URL" 82x36 (28px from `sm` up as before).
11. **Indicators by keyboard and touch.** Type icon, PR count, linked count, duplicate mark and the Links-section kind icon are `tabIndex={0}` spans with the project's `ring-base-content` focus ring; the existing Tooltip opens on focus. Checked at 1440: Tab reached "2 pull requests, best is draft" and "Linked to 1 task", the tooltip opened, box-shadow = 2px ring `rgb(240,242,245)` over a 1px base offset (dark); 28 focusable indicators on the page.
12. **Aligned titles.** `TaskTypeBadge reserveSlot` renders a 14px slot on a Task row. At 1440 and 1024 every title in the pinned card and all groups starts at x=410/411.
13. **View-only Type.** `TaskTypeSelect` with `disabled` renders `TaskTypeBadge withLabel showTask` at full contrast. Checked as a View-only member on the task page (Bug, full contrast; ref row shows Copy only).
14. **Duplicate cue.** `TaskDuplicateLine` under the title on the page (mobile and desktop heros) and in the panel header: "Duplicate of #2 Checkout fails when the cart has a discount code", linked. Rendered on the page at 1440 and 390 and in the inbox panel. The hidden-original line needs BE (see above).
15. **Naming and layout.** "Add link" is "Link a task" (the other button stays "Add URL"). The Ref row is a `FieldRow` in the properties card after Type (desktop) and a row in the mobile Properties card; a viewer with no ref sees no row; `TaskExternalRef` got `layout="row"` for it. The panel has no properties card, so its ref stays under the title. Type row label icon is neutral (`text-current`). `TaskDependencies` header icon is `GitBranchIcon` (matches the page); the Links header keeps the link icon. Seen in the inbox panel.
16. **Status settings.** Row shows "Role: …" only when it differs from the name (case-insensitive): "Waiting on You" shows "Role: Waiting on owner", Todo/In Progress/Done show nothing. Add and edit forms: one-line help under Dashboard category ("Sets which overview group counts tasks in this status.") and Role ("Tells agents what this status means, such as where new tasks land."), wired with `aria-describedby`. Statuses select shows `templateShortLabel` computed from the template's seeds ("Default (4 statuses)", "Full workflow (9 statuses)", per the lead's correction; the full list stays in `title` and in the chips). Escape closes the add and edit form from any control inside it; an open select or popover takes the key first (window capture listener, `data-state="open"` check, because a closed select stays mounted). Checked: first Escape closed the open Role list only, the second closed the form.
17. **Pre-existing a11y.** Status row "..." button: `aria-label="Options for status <name>"`, focus ring, and the container shows it for keyboard focus (`sm:has-[:focus-visible]:opacity-100`, plus `focus-visible:opacity-100` on the button). Checked: Tab from the drag handle lands on it with opacity ~1 and a ring. Onboarding and Create-project swatches: `aria-label="Color: Blue"` etc., `aria-pressed`, focus ring; the Create-project dialog shows the ten names. The status add/edit color trigger got "Status color".

## Notes
- Group header in the single scroller keeps its hover background; I did not add an opaque background because the header is exactly the visible width and nothing slides under it.
- List titles on rows that have link indicators still get about 96px at 1024 with the sidebar open (the existing `min-w-24` floor); the chip no longer takes their space. Seen and left as is.
- Not rendered: Sprint view (no sprint seeded), hidden-original duplicate line, a thrown save in the ref editor, themes other than forest.
- I formatted my own files with `biome format --write`; the diff only touches my edits. Biome `check` still reports a large backlog in these files (advisory); I fixed the findings in my new lib files.
- The report is in the worktree (`.superpowers/sdd/2026-12-05-pm-features/final-fix-wave-ui-report.md`) because writes to the shared checkout path are refused for this agent.
- One shell slip: I ran a one-off host python text edit on `task-type-badge.tsx` early on (no installs, no package tools). Everything after that used Edit/Write.
