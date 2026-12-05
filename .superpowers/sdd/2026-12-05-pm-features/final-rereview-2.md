**Scoped re-review of 0.12.0 final fix wave 2 (39a26db..82f4186)**

All items are fixed. I found no Critical or Important breakage, and three Minor issues. The review was read-only: I ran no tests, typecheck or browser, so the UI report's measured values and test counts are unverified by me. My checks were against the diff and the merged tree.

## Verdict per item

| Item | Verdict | Check |
|---|---|---|
| BE2-1 restore batching | ADDRESSED | `lib/trash.ts:144-177` runs both Drizzle updates in `chunk(…, 5000)` inside the same savepoint transaction. The raw clash statement binds one JSON parameter (`:116-118`). The new test asserts batches of 5000/5000/2000 and one savepoint. |
| BE2-2 archived reader project | ADDRESSED | `redactHiddenActivityTargets` takes `readerSpaceId`. `getTaskActivity` passes `ctx.spaceId`, which is validated by `requireViewAccess`. `getSpaceActivity` passes the checked `spaceId`. Three tests cover keep, still-strip-other and no-argument. The workspace overview passes none, which is correct because it has no single project. |
| UI2-1 typecheck break | ADDRESSED | `TaskLinksView.hiddenDuplicateOf` is a required boolean (`task-link-service.ts:95`). The fixture in `lib/task-duplicate-cue.test.ts:14` supplies it, and the `TaskLinksWithHiddenOriginal` shim is gone. The one other fixture, `lib/task-links-ui.test.ts:42`, already had the flag. |
| UI2-2 ref editor focus | ADDRESSED | The effect in `task-external-ref.tsx` focuses the input on `editing && error && !saving`. It re-runs when `saving` ends, and Cancel clears the error. |
| UI2-3 link picker | ADDRESSED | `notInArray` is applied before `limit` in both the recent and typed queries. Ids are de-duplicated and capped at 200, and the filter grants no access. The only other caller, `task-dependencies.tsx`, still works through the default `[]`. |
| UI2-4 status-row menu | ADDRESSED | The row uses `DropdownMenu`. The Escape-from-edit focus return finds the button by `data-status-options`, in an effect on `editingId`. See Minor 1. |
| UI2-5 unnamed comboboxes | ADDRESSED | `aria-label="Status type"` is on the type select. `StatusChoiceField` uses `Label id` plus `aria-labelledby`, and `Label` and `SelectTrigger` both forward the props. |
| UI2-6 tooltip Escape | ADDRESSED | See Minor 2 for a side effect. |
| UI2-7 contrast | ADDRESSED | Base-content text on a tinted background in the task-page Status chip (both places), the Board count chips and the Sprint Board count chips. |
| UI2-8 Sprint scroller | ADDRESSED | One `@container overflow-x-auto` wrapper holds every group and the No Status group. The sprint-list `DndContext` has no `DragOverlay` (the one at `:2421` belongs to the board `DndContext`). The container's layout containment therefore doesn't shift any fixed-position overlay. |
| UI2-9 number column | ADDRESSED | `min-w-11` on the number cell in `task-list-row.tsx`. |
| UI2-10 long ref | ADDRESSED | `truncate` plus `title={value}` in `layout="row"` only. Under a title it still wraps. |
| DOCS2-1 activity keys | ADDRESSED | `docs/task-model.md:231-235`, `docs/permission-model.md:101` and both bug docs match the code. `lib/activity-redaction.ts:19-24` strips `target_title`, `target_number` and `depends_on_task_title`. |
| DOCS2-2 ref text and panel | ADDRESSED | The text equals `REF_TAKEN_TEXT` in `lib/external-ref-ui.ts:14`. `layout="row"` appears only in `task-detail-page.tsx`, and the panel renders the inline layout under the title. |
| DOCS2-3 trash batching | ADDRESSED | The 5000-batch claim matches `lib/trash.ts`: one JSON parameter for the raw statement, then 5000-id updates in one transaction. The sentence is scoped to `restoreTasks()`, so it is accurate. |
| DOCS2-4 Sprint scroll note | ADDRESSED | No doc describes the Sprint list scroller (no hits for 896, `min-w-224` or "scroller"), so nothing needed changing. |
| Follow-up pills | ADDRESSED | `my-tasks-view.tsx`, `agent-task-row.tsx` and `closed-sprint-view.tsx` now use `text-base-content`. The colored dot and tinted background stay. |

## Shared-primitive review

**`components/ui/dropdown-menu.tsx`** is safe for all nine callers:
- Every caller is uncontrolled (no `open=`). `openedByKeyboardRef` is written only by the trigger click, so no stale `true` can leak into a code-driven open.
- A mouse click (`detail` ≥ 1) leaves focus where it was, as before. The old focus effect never worked, so no mouse-open behavior changes.
- A menu with no items retries 10 frames and stops. The cleanup cancels the frame, and the strict-mode double effect is harmless.
- The `create-task-modal` and `task-detail-panel` menus sit inside a Popover, Dialog or Sheet. Escape closes only the top layer, because `useDismiss` only handles the top entry of `overlayLayers`. The dialog focus trap treats focus inside an open layer as not escaped.
- The List shortcut handler returns early on `isOverlayOpen()`, so Enter and Escape in a keyboard-opened menu don't reach the rows. Return-focus to the trigger is unchanged.

**`components/ui/tooltip.tsx`**:
- The listener is attached only while a tooltip is open, and Escape with no tooltip open behaves exactly as before.
- `stopPropagation` at `document` capture does not block other `document` capture listeners. `useDismiss` for Dialog, Popover, Select and Menu, and the focus trap, still run. Window capture listeners run earlier still, so the ref editor's Escape is unaffected.
- What it blocks is window and document bubble listeners and React or ProseMirror key handlers, such as the List's Escape that clears the selection and blurs.
- Tooltips are not in `overlayLayers`, so the dismissal order is unchanged.

## New breakage

**Critical:** none.

**Important:** none.

**Minor**

1. **Options button disappears while its menu is open from the keyboard.**
   - Location: `components/list/list-statuses-settings.tsx:~876`, the container with `sm:opacity-0 sm:group-hover:opacity-100 sm:has-[:focus-visible]:opacity-100`.
   - Scenario: at `sm` and up, a keyboard user opens Options and focus moves into the portaled menu. `:focus-visible` is no longer inside the container and the pointer isn't over the row, so the trigger the menu is anchored to goes to `opacity-0` until the menu closes.
   - Fix: add `sm:has-[[aria-expanded=true]]:opacity-100` to that container.

2. **A hover-parked tooltip swallows the first Escape from everything else.**
   - Location: `components/ui/tooltip.tsx:183-188`.
   - Scenario: the pointer rests on an indicator and its tooltip is open. The user presses Escape to clear the List selection, cancel an inline edit, or close a mention list. The tooltip takes it, so those handlers need a second press.
   - Fix: keep `setOpen(false)` on every Escape. Call `event.stopPropagation()` only when `triggerRef.current?.contains(document.activeElement)`, which is the keyboard-focus case that item 6 targets.

3. **Status group-header pills still use colored text.**
   - Locations: `app/(app)/[workspaceId]/[spaceId]/list/[listId]/_components/list-view.tsx:874` and `components/sprint/sprint-list-view.tsx:491` (`color: status.color` on a `${color}12` tint, 2xs bold).
   - Scenario: this is the same low-contrast pattern as the pills just fixed. It is pre-existing and not on a named surface.
   - Fix: set `text-base-content` on the pill and drop `color: status.color`. Keep the dot and the border tint.

I did not count the doc wording on "a restore of any size" as a finding. The caller `restoreDeletedTasks` (`app/actions/trash.ts:123`) still binds one parameter per id in `trashedIdsInWorkspace`. That only matters above about 65k ids, and the sentence is scoped to `restoreTasks()`.

## Verdict

**With fixes.** The fix round is sound and nothing blocks release. Under the owner's no-deferring rule, apply the three small Minor fixes in this wave.

Skills used: none matched. I saved no memory notes.

Files: `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/components/ui/dropdown-menu.tsx`, `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/components/ui/tooltip.tsx`, `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/components/list/list-statuses-settings.tsx`, `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/lib/trash.ts`.