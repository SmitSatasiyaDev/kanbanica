# 0.14.0 final fix wave, UI part: report

Branch `wt-14fw-ui` from `feat/pm-integrations` (0524516).

Checks (remote Docker host, node:26-bookworm-slim, final run): `pnpm typecheck` clean, `pnpm lint:tokens` clean, `pnpm test` 4810 passed and 15 skipped (254 files passed, 7 skipped). `biome check --linter-enabled=false` (format and import order) is clean on the changed UI files. The full `biome check` is not clean on the base branch (about 150 existing lint findings), so I used only the format and import-order part.

Render checks: throwaway Docker stack (postgres:16 + node:26 next dev, own volumes, torn down with `down -v`) and BrowserOS Neo, 1440 and 390, dark and light (emulated `prefers-color-scheme`). The seed had one project, one list, three tasks and an enforced `task` template (required section "Acceptance criteria", required Priority and Assignee). The tab group is closed and the stack, volumes and remote copy are removed.

## Item 1: subtask mode in the create modal

- `components/task/create-task-modal.tsx` takes `subtaskOf` (`{ id, title }`) and `initialTitle`.
  - In subtask mode it calls `createSubtask(workspaceId, spaceId, parentId, title, extra)`.
  - It shows "Subtask of <parent title>" above the title.
  - The dialog title, tab, placeholder, name and button read "subtask". The list is fixed (no control; `listId` and `statuses` are the parent's).
  - Epic is disabled in the Type select and the Epic row is hidden.
  - The template's Required block, the custom-field editors, the section rule and the late template load are the same code path as a top-level create (no second modal).
- New `components/task/subtask-more-options.tsx`: the "More options" link (text-xs underline, `focus-visible` ring `ring-base-content` with offset, as CLAUDE.md asks outside `components/ui/`).
  - Board card: in the Add subtask popover, under the field. The modal is mounted per card on first use and stays after, so it can animate closed.
  - Task page: under the subtask field. The Enter and Save handlers are now one `addQuickSubtask()` (they were two copies).
  - A quick subtask refused by an enforced template shows the toast, then opens the modal with the typed title (`isTemplateRefusal`, `lib/card-template-ui.ts`).
  - Task panel: has no "Add subtask" input today (`components/task/task-detail-panel.tsx` only shows a count), so there was nothing to wire. The doc says so.
- `TEMPLATE_HELP` has "Enforce also applies to subtasks." `docs/task-model.md` has the subtasks bullet and a new "Subtasks on the web" paragraph.
- **Crossed the file list (needs the other part to know):** the web `createSubtask` action in `app/actions/task.ts` accepted only title, status, type, ref, tags and custom fields, so the modal could never meet a template that requires a section, Priority, Assignee or Due date. I added `description`, `priority`, `dueDateEnd` and `assigneeIds` to its `extra` (passed through to the service, which already supported them) plus one test in `app/actions/task-limit-enforcement.test.ts`. It is one additive hunk in the action's signature and body, with no overlap with the BE items I can see.
- Tests: `isTemplateRefusal` is checked against `templateRequirementsMessage` output (section plus field, field only) and against other errors; `requiredName`; the action test.
- Checked, enforced template (Board, task page, 1440 and 390):
  - Quick subtask on a card: toast then modal, title kept, Required line "Required: Acceptance criteria, Priority, Assignee. ..." shown.
  - Create with nothing filled: the inline alert shows the refusal and no toast appears (toast count 0 at 390; the alert is inside the viewport).
  - After Priority High, Assignee Sam and text under "Acceptance criteria": "Subtask added". DB row `parent_task_id = t1`, `list_id = l1`, status Todo, priority HIGH. The parent card then shows "1 subtask". On the task page the new row appears.
  - With Enforce off, a quick subtask on the task page still saves directly (no modal, field cleared, row added).
  - 390: no horizontal overflow (`scrollWidth` 390), modal fits.

## Item 2: GitHub Remove confirm

`github-integration-settings.tsx`: the confirm is the default variant with `bg-error text-error-content hover:bg-error/90`. The row Remove button ignores a click while a regenerate or revoke is busy (`!busy && onRemove`) and has `aria-busy`.
Measured text contrast on the filled button: dark 5.84:1 (248,113,113 on 69,10,10), light 4.83:1 (white on 220,38,38). Both screenshots viewed.

## Item 3: form-control borders

`border-base-300` became `border-base-content/50` in `input`, `textarea`, `checkbox`, `select` trigger, `radio-group`, `epic-picker` trigger; the unchecked `switch` border is `data-unchecked:border-base-content/50` (track fill unchanged). The `focus-visible:` and `aria-invalid:` border classes still come later and win.

Measured on the rendered pages (computed border composited over the ancestors' backgrounds; before: 1.17:1 in light):

| Control | Surface | Light | Dark |
|---|---|---|---|
| Input (card template name) | page | 3.50 (surface 247,249,251) | 4.85 (13,15,18) |
| Checkbox, unchecked | page | 3.50 | 4.85 |
| Switch, unchecked | page | 3.50 | 4.85 |
| Type select trigger (create modal) | elevated | 3.54 (255,255,255) | 4.39 (36,42,51) |
| Epic picker trigger | elevated | 3.54 | 4.39 |
| Radio, unchecked (bulk assign dialog) | elevated | 3.54 | 4.39 |
| Textarea (support ticket dialog) | elevated | 3.54 | 4.39 |

All at or above 3:1. The lowest is 3.50. The Select trigger on the card-template page was not found by my selector, so the select value comes from the create modal.

## Item 4: Dialog, AlertDialog, Sheet

Dialog X is `size-9 top-3 right-3`: measured 36 x 36 px, 12 px from the top and right, no overlap with the title in the support ticket dialog. `alert-dialog.tsx` and `sheet.tsx` overlays have `m-0` after `inset-0` (by reading; neither was opened in the stack).

## Item 5: eyebrow and restart-required badge

`orbit-page-header.tsx` eyebrow is `text-success-strong`: measured 8.35:1 in light (20,83,45 on 244,245,247) and 17.48:1 in dark. `integration-status-badge.tsx` "restart-required" is `text-base-content` with the existing warning dot (by reading; the state needs a saved Google setting, not seeded).

## Item 6: switch forms

`mcp-settings-form`, `password-signup-settings-form` and `notification-email-settings-form`: `disabled={saving}` is gone. `handleChange` returns early while saving, and the Switch has `aria-busy={saving}`. Checked on Orbit notifications: the switch is not disabled and keeps focus after the click and after the save, and the value toggled and toggled back.

## Item 7: epic chip

`epicChipLabel` and its test block are deleted. I kept the `epicFullLabel` test and moved the 24-character and surrogate-pair cases onto `epicChipTitle`. `epic-chip.tsx` uses `text-[color:color-mix(...)]`.

## Item 8: Biome import order: no change, the review was wrong

`lib/card-template-ui.ts` already had `CUSTOM_FIELD_KEY_PREFIX` before `cleanTemplateBody`. I made the reviewer's change, and Biome 2.6.9 (`assist/source/organizeImports`, "Sort the imported names") asked for the original order, so I reverted it. Biome is clean on the file now. The lead's correction message says the same. `lib/services/card-template-service.ts` belongs to the BE part (its item 9): run Biome there and follow the tool's order, not the review's.

## Item 9: label in name

`custom-field-editors.tsx`: an empty text, single-select or date control is named `${label}: ${placeholder}` ("Set value", "Pick a date" or the caller's `emptyPlaceholder`) instead of "not set".

## Item 10: create modal

- No toast for a template refusal (the `role="alert"` line carries it); other errors such as the task limit still toast. The alert scrolls into view when it appears, because the Create button is in the footer.
- The Epic row has `className="h-7"`: measured 28 px, next to chips at 26 px.
- Required built-in chips get ", required" in the accessible name: seen as "Assignee, required", "Priority, required" and, after a pick, "High, required" and "Sam, required".
- **Deviation:** `aria-required` is not allowed on `role="group"`, so the required custom-field groups say it in their label instead (the label text gets a visually hidden ", required").
- Also added: `aria-label="Close"` on the modal's own close button, which had none.

## Concerns

- Item 1 touches `app/actions/task.ts` and its test (see above).
- BE item 9 (import order in `lib/services/card-template-service.ts`) rests on the same wrong review claim, see item 8.
- Board "Add subtask" and the other card quick actions only appear on hover and are hard to reach on touch (existing; not changed here).
- Not rendered: alert-dialog and sheet overlays (`m-0`), the "restart-required" badge, the Orbit switches other than Notifications, the project panel (no subtask input exists).
