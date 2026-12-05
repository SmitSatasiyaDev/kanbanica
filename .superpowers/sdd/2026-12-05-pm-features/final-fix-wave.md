# 0.12.0 final fix wave

Base: `feat/pm-card-model` at 03736b2. Every item below is fixed in this release; nothing is deferred.
The wave is split into three parts with disjoint files: **BE** (implementer), **UI** (ui-designer), **DOCS** (docs-writer).
Each part fixes only its own items. If an item needs a file another part owns, say so in the report instead of editing it.

Source reports (read for detail and exact line numbers; numbers refer to 03736b2):
- Backend review: `final-review-backend.md`
- UI and docs review: `final-review-ui-docs.md`
- Rendered UI review (rendered at a6b7328, older than 03736b2; re-check each item before fixing): `ui-review-final.md`

## BE — anthology:implementer

Files: `lib/**`, `app/actions/**`, `app/api/**`, `app/(app)/[workspaceId]/layout.tsx`, `app/(app)/[workspaceId]/[spaceId]/list/[listId]/page.tsx`, `db/**`, tests.

1. **Activity meta leaks titles across projects** (backend I1, ledger line 68). Two halves:
   - Write side: `link_added`/`link_removed` in `lib/services/task-link-service.ts`, `dependency_added`/`dependency_removed` in the same service and in `app/actions/task-dependency.ts` write `target_title`/`target_number` only when the target task is in the same project as the task. Otherwise omit both keys.
   - Read side (rows already in production from before 0.12): `getTaskActivity`, the project activity reader and the workspace overview reader strip `target_title`/`target_number` from `link_*` and `dependency_*` meta when the viewer can't open the target's project. Look up the target ids in one query per call, not per row. Follow how epics are redacted on read, if that helper exists on this base; otherwise add one small shared helper.
   - Tests for both halves.
2. **Trashed duplicate original** (backend I2). In `linkCard`, inside the locked transaction, treat `task_link` rows whose other end has `deleted_at` set as absent for the duplicate, chain, has-duplicates and 100-link-cap checks. If the caller's own `duplicate_of` row points at a trashed task, delete that row before inserting the new one, so the partial unique index can't raise. Tests.
3. **Restore second conflict** (ledger T3). `restoreDeletedTasks` (`app/actions/trash.ts`) catches a second external-ref conflict and returns `{ error: "Some tasks changed while restoring. Try again." }`. This exact string is fixed; DOCS uses it. Test.
4. **Restore parameter count** (backend Minor 3): bind the id list once (`= ANY($1::text[])` or the uuid array type that matches the column), or chunk. Test or a comment proving one bind.
5. **Sidebar tie-break** (ledger T9): `app/(app)/[workspaceId]/layout.tsx` lines ~199 and ~229 use `.orderBy(...firstListOrder())`.
6. **`markAllSprintTasksDone`** (`app/actions/sprint.ts` ~620) uses `doneStatusId(db, listId)` from `lib/status-landing.ts` instead of the first CLOSED status. Test.
7. **`getActiveSprintView` declared return type** gains `listId: string; role: StatusRole | null` on its statuses.
8. **Link picker search in SQL** (UI/docs I3): `searchTasksForDependency` matches in SQL: `ilike` on title with `%`, `_` and `\` escaped, OR `seqNumber = n` when the query is `#n` or `n`; `limit 10`; keep the accessible-space and `notDeleted()` filters. Tests.
9. **`loadLinkSummaries`** runs its three independent queries with `Promise.all`, and the list page runs `getAccessibleSpaceIds` alongside where it doesn't depend on it.
10. **CSV Type column** (backend Minor 1). Ruling: an unknown type value becomes a row warning and the row imports as `task`; an epic on a subtask stays an error. Keep the `issue type` alias. Tests.
11. **`externalRef` non-string** (backend Minor 5): `task-service.ts` ~1559 and ~2342 guard with `typeof raw === "string"` and return `EXTERNAL_REF_INVALID_ERROR`. Tests.
12. **Revert the unrelated reformat** at `app/actions/list.ts` ~265.
13. **Onboarding statuses** (backend Minor 6). Ruling: `app/actions/onboarding.ts` builds its statuses from `DEFAULT_STATUSES` in `lib/status-templates.ts` (names, types, roles, colors), so it can't drift. Cost: a new workspace's first list uses the template colors.

Don't change the text of any error string that is in `SAFE_ERRORS` (MCP output is public API). UI maps friendly text on its side.

## UI — anthology:ui-designer

Files: `components/**` (excluding `components/ui/` unless an item says so), `app/(app)/**/_components/**`, `app/(app)/**/page.tsx` only for task-page layout markup (not the list `page.tsx`, which BE owns).

1. **`TaskExternalRef` lock** (UI/docs I1): `save` uses try/catch/finally (`setSaving(false)` in finally, toast on throw). Both `handleExternalRefSave` copies (`task-detail-panel.tsx`, `task-detail-page.tsx`) catch a `load()` failure after a successful save and still report success.
2. **Ref editor wording** (UI review 3, UI/docs Minor 11): an empty draft acts as Clear. Map the API errors to plain text in the component: invalid → "Enter a ref of up to 200 characters, or use Clear."; taken → "Another task in this workspace already uses this ref." Show both inline under the field (error state on the input), not only as a toast. Clearing a ref shows `toastWithUndo` like link removal. Escape cancels the edit wherever focus is inside the editor (including on Save).
3. **Sprint create modal statuses** (UI/docs I4): pass only statuses whose `listId` is `createListId || listId`; fall back to all when none match.
4. **Sticky group headers** (UI/docs Minor 7): `PinnedSection` header, `StatusGroup` header and the Sprint group header get `sticky left-0` (with a background) so the chevron and select-all stay visible while the group scrolls sideways.
5. **One horizontal scroller for the List** (UI review 2): all groups of a List share one horizontal scroll container, so the columns stay aligned and the Actions column scrolls with every group. Keep the 896px floor.
6. **Ref chip at narrow widths** (UI review 2). Ruling, replacing the earlier "hidden only in linked rows under 28rem": the ref chip is hidden under 28rem on every row (the detail view shows it); when shown, it truncates with an ellipsis (`min-w-0`, `truncate`), never a hard clip.
7. **`create-task-modal.tsx`** ~764: after the manage-statuses dialog deletes the selected status, fall back to `landingStatusOf(updated, listId)?.id ?? updated[0]?.id ?? ""`.
8. **`handleTypeChange`** (both copies): hold the picked type in local state until the refetch returns, so the Select doesn't snap back.
9. **Light-theme contrast** (UI review 1). Ruling: every text use of a type or PR-state color (type labels, group-header labels, PR counts, the Open pill, Merged) reaches 4.5:1 in both light and dark themes; icons need 3:1. Pick the approach (icon keeps the color and the text goes to `text-base-content`, or a tinted pill with base-content text) and measure it on the rendered page in both themes. Check Merged on 03736b2 (0099957 moved it to `text-info`); fix it if it still fails.
10. **Links row names and targets** (UI review 4, UI/docs Minor 12): `aria-label` with the row context, for example "Remove link to #4 Bulk edit" and "Pull request state for northwind/web#415". At mobile widths Remove, the PR-state select and the add buttons are at least 36px (`size-9` / `min-h-9`).
11. **Indicators reachable by keyboard and touch** (UI review 6): the type, PR and link indicator spans are focusable (`tabIndex={0}`, the project's focus ring) and their tooltip opens on focus. Use the existing Tooltip primitive.
12. **Aligned titles** (UI review 7): reserve the type-icon slot on every List row, so Task rows line up with typed rows.
13. **View-only Type** (UI review 8): a user who can't edit sees `TaskTypeBadge withLabel` at full contrast instead of a disabled Select.
14. **Duplicate cue on the task page and panel** (UI review 9): a small "Duplicate of #N" line under the title, linking to the original when the viewer can open it; when they can't, "Duplicate of a task in a project you can't open" with no link.
15. **Naming and layout** (UI review 10): "Add link" becomes "Link a task"; the Ref row moves into the properties card like the other rows; the Type row label icon is neutral like the others; the inbox panel uses different icons for Dependencies and Links, matching the task page.
16. **Status settings** (UI review 11): show the role only when it differs from the status name, labelled "Role: …"; in the edit form, give the dashboard category and the role one-line help each so they don't read as the same thing; the Statuses template select shows a short label ("Full workflow (8 statuses)") since the chips below list them; Escape closes the inline status edit.
17. **Pre-existing a11y** (UI review 12): the status-row "…" menu button gets an accessible name and becomes visible on keyboard focus (`focus-visible:opacity-100`); the Starter and Create-project color swatches get names ("Color: <name>") and pressed state.

Render-check your work in BrowserOS Neo (dark and light, 1440 / 1024 with sidebar / 390) before finishing.

## DOCS — anthology:docs-writer

Files: `docs/**` only. (`CLAUDE.md` and `CHANGELOG.md` are the lead's at release.)

1. `docs/task-model.md:197` and `docs/permission-model.md:101`: split the hidden counts. MCP `get_task` counts every hidden link in `links.hiddenCount`, blockers included. The web Links section shows `hiddenLinkCount` as "+N in projects you can't open": hidden related and duplicate links only, because blockers show in Dependencies. Add "blockers included" to the `mcp.md` §15.1 wording. Delete the marker at `task-model.md:217`.
2. `task-model.md:73`: Board complete/reopen is the card's Complete/Reopen toggle; a drag goes to the column dropped on.
3. `task-model.md:74`: "Done, never Cancelled" holds with a `done`-role status; otherwise the first CLOSED status is used.
4. `task-model.md:204`: "the task panel (inbox and deep link)".
5. Restore retry markers (`trash.md:42`, `trash.md:71-73`, `task-model.md:133`): replace "A second conflict after the retry is not handled yet: it throws" with: a second conflict returns "Some tasks changed while restoring. Try again." and nothing is restored; trying again works. Remove the markers.
6. Upgrade note (backend Minor 2): a board with an OPEN status before "Todo" (for example Backlog, then Todo) now lands new web tasks in Todo, because the backfill gives "Todo" the `todo` role; clearing the role in status settings restores the old landing.
7. Reflect the UI rulings where the docs describe them: "Link a task" button name, the ref chip hidden under 28rem on every row, the "Duplicate of #N" line, the Ref row inside the properties card, empty ref save = Clear with undo, CSV unknown Type = warning + imports as Task (epic on subtask stays an error), onboarding uses the default statuses.
8. No `CHECK AFTER FINAL WAVE` marker may remain anywhere in `docs/`.
