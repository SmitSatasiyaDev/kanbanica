Review of the UI and docs half of 0.12.0 (`417c01d..03736b2`, merged code at `03736b2`). I read every file in scope and the surrounding callers. I did not run tests, since the brief bars host package tools.

## Strengths
- Type, ref and link concepts are built once and reused. `TaskTypeBadge`, `ExternalRefChip`, `TaskLinkIndicators` and `TASK_*_FILTER_OPTIONS` serve List, Board, panel and page, so they look the same in each.
- The status-pick logic is pure and client-safe (`lib/status-ui-picks.ts`, `status-choice.ts`, `status-role-options.ts`). The `role` column reaches every status loader I checked: the List page's full-row select, `getListStatuses`, and both Sprint selects.
- `TaskExternalRef` handles Escape on the window capture phase, follows live value changes only while not editing, and returns focus afterwards.
- The Links section has an undo toast on removal, an optimistic PR-state change with rollback, an `http(s)`-only href guard, and `sr-only` "opens in a new tab" text.
- Persisted type and link filters are sanitized on read. Type drag-and-drop toasts the server error and rolls back.
- Focus rings follow the project's `ring-base-content` rule outside `components/ui/`.
- Most docs claims match the code. I checked the role labels, template labels, filter locations, the 28rem breakpoint, the Type select position, the Links accordion rule and the "not in 0.12.0" surfaces.

## Critical
None.

## Important

1. **`TaskExternalRef` can lock the editor.**
   - Where: `components/task/task-external-ref.tsx:130-141` (`save`), fed by `handleExternalRefSave` in `components/task/task-detail-panel.tsx:510-521` and `task-detail-page.tsx:1129-1141`.
   - Failure: `setSaving(false)` only runs on the happy path. If `updateTask` rejects (network drop) or the post-save `await load()` rejects, `saving` stays true. The input and the Save and Cancel buttons are disabled. A disabled input can't hold focus, so the Escape handler (which needs `activeElement === input`) does nothing either. The user must reload. A refetch failure after a successful save does this too.
   - Fix: wrap `save` in `try { ... } catch { toast.error("Couldn't save the ref"); return false } finally { setSaving(false) }`. In both `handleExternalRefSave` copies, catch the `load()` failure so the saved ref still counts as success.

2. **Docs contradict the shipped code, and 3 `CHECK AFTER FINAL WAVE` markers are still open.**
   - `docs/task-model.md:197` says the Links note "covers the new `links` data (blockers included)". The code shows `hiddenLinkCount` (related and duplicate only) in `components/task/task-links.tsx:289`. Rewrite as: "MCP `get_task` counts every hidden link in `links.hiddenCount`, blockers included. The web Links section shows `hiddenLinkCount` as "+N in projects you can't open": hidden related and duplicate links only, because blockers show in Dependencies." Then delete the marker at line 217.
   - `docs/permission-model.md:101` says task detail "counted in `hiddenCount`". Split it the same way.
   - `docs/task-model.md:73`: Board reopen is the card's Complete/Reopen toggle (`board-view.tsx:757-770`), not a drag between columns. A drag goes to the column dropped on.
   - `docs/task-model.md:74`: "Done, never Cancelled" holds only with a `done`-role status. `pickDoneStatus` otherwise takes the first CLOSED status. Add "(first CLOSED status when no status has the `done` role)".
   - `docs/task-model.md:204`: "the inbox panel" should read "the task panel (inbox and deep link)". `TaskDetailPanel` is used by `notifications/page.tsx` and `task-deep-link.tsx`.
   - The two restore-retry markers (`docs/trash.md:42` and `:71-73`, `docs/task-model.md:133`) depend on the backend fix, which is not in `03736b2`. When it lands, replace "A second conflict after the retry is not handled yet: it throws" with the real `{ error }` text and what the restore does, then remove both markers.

3. **The Links "Add link" picker can't find older tasks.**
   - Where: `app/actions/task-dependency.ts:232-253` (`searchTasksForDependency`), called from `components/task/task-links.tsx:~616`.
   - Failure: it reads the 50 most recently updated tasks in the workspace and filters title or number in JavaScript. In a workspace with more than 50 newer tasks, "Duplicate of" or "Relates to" can't find the original. Searching for `#12` finds nothing even though the placeholder promises it. The dependency picker already had this limit, but Links makes it a headline flow.
   - Fix: push the match into SQL: `or(ilike(task.title, \`%${escaped}%\`), eq(task.seqNumber, n))` with `limit 10`, keeping the accessible-space and `notDeleted` filters.

4. **The Sprint create modal offers statuses from other lists.**
   - Where: `components/sprint/sprint-list-view.tsx:1911-1925`.
   - Failure: the modal gets all merged statuses, but the task is created in `createListId`. The default pick is now list-aware (`landingStatusOf(…, listId)`). The dropdown can still select another list's status, and the web `createTask` accepts it (`task-service.ts:1762-1766`). The task ends up with a status that belongs to a different list.
   - Fix: pass `statuses={createStatuses}` with `createStatuses = effectiveStatuses.filter(s => s.listId === (createListId || listId))`, falling back to `effectiveStatuses` when none match. Statuses derived from tasks have no `listId`.

## Minor

5. `app/actions/sprint.ts:957-963`: the declared return type of `getActiveSprintView` lacks `listId` and `role`. Both are returned at runtime (`:1143-1152`) and read by the Sprint view. Add `listId: string; role: StatusRole | null` so TypeScript checks the path.
6. `app/(app)/[workspaceId]/layout.tsx:199`: the sidebar list query has no id tie-break, so the copy-source label can name a different list than `statusSeedsFromProject` copies. Use `.orderBy(...firstListOrder())`. Line 229 (archived lists) doesn't feed copy sources.
7. `list-view.tsx` `PinnedSection` (~`:376-400`) and the `StatusGroup` header (`:~839`): when the 896px floor makes the group scroll sideways, the header scrolls out of view with the rows, so the collapse chevron and select-all vanish. Add `sticky left-0` to both headers. Use the same on the Sprint group header.
8. `app/actions/sprint.ts:620-625` (`markAllSprintTasksDone`): it still takes the first CLOSED status by `orderIndex`. That is the "Cancelled before Done" case this release fixed for `complete_task` and the Board. Use `doneStatusId(db, listId)` from `lib/status-landing.ts`. This is backend code, so please pass it to the other reviewer.
9. `components/task/create-task-modal.tsx:764-768`: after the manage-statuses dialog deletes the selected status, the fallback is `updated[0]`, which is Plans on Full workflow. Use `landingStatusOf(updated, listId)?.id ?? updated[0]?.id ?? ""`.
10. `handleTypeChange` (`task-detail-panel.tsx:500`, `task-detail-page.tsx:1119`): the Select snaps back to the old type until `load()` returns. `load()` also refetches members, tags and custom fields. Hold the picked value in local state until the refetch finishes.
11. `task-external-ref.tsx`: saving an empty draft shows the API text "externalRef must be 1 to 200 characters…". Treat an empty draft as Clear, and give the web a plainer message. "Clear ref" has no undo toast, unlike link removal, and clearing an agent's retry key is hard to notice.
12. `task-links.tsx:395-401`, `:526`: every row's remove button and PR-state select has the same accessible name ("Remove link", "Pull request state"). Add the row context, for example `Remove link to #12`.
13. `app/(app)/[workspaceId]/[spaceId]/list/[listId]/page.tsx:~275-287`: `getAccessibleSpaceIds` and the three queries in `loadLinkSummaries` (`task-link-service.ts:1184-1234`) run one after another on every load and every realtime `router.refresh()`. They are not N+1, but run the three link queries with `Promise.all`.
14. `CLAUDE.md` "Feature Docs" has no row for `docs/task-model.md`. Add one so the next author reads it first. The lead can do this at release.

## Triage of the UI and docs "Final-wave:" items

| Item | Verdict |
|---|---|
| `TaskExternalRef` `setSaving` in `finally` and refetch failure | Must fix (Important 1). |
| `getActiveSprintView` declared status type | Fix, one line (Minor 5). Runtime is correct. |
| Pinned header sticky-left | Fix (Minor 7), and apply the same to the status-group and Sprint headers. |
| Sprint create modal offers only `createListId` statuses | Must fix (Important 4). |
| Sidebar `spaceListMap` id tie-break | Fix, one line (Minor 6). |
| Docs: Board reopen and complete are the toggle | Must fix (`task-model.md:73`). |
| Docs: "Done, never Cancelled" only with the done role | Must fix (`:74`). |
| Docs: inbox and deep-link panel wording | Must fix (`:204`). |
| Docs: strike the stale report Concerns and recheck list | I couldn't check this. It lives in `.superpowers/`, outside my scope. |
| `CHECK` marker, `hiddenCount` | Resolvable now, since `hiddenLinkCount` shipped in `0099957`. See Important 2, which also covers `permission-model.md:101`. The `mcp.md` §15.1 text can stay. Add "blockers included" so it isn't read against the web note. |
| `CHECK` markers, restore retry (`trash.md:42`, `task-model.md:133`) | Blocked on the backend fix. The doc text is ready to edit once the error string is final. |

## Declined to judge
- Backend services and actions (`task-link-service`, restore, migration 0046, MCP tools). The other reviewer covers them. I touched them only where the UI calls them (`searchTasksForDependency`, `markAllSprintTasksDone`, `loadLinkSummaries`).
- Pixel-level rendering and contrast. The ui-reviewer is rendering the pages.
- Type, ref and link data missing from Sprint rows, My Tasks, Calendar and the search palette. The plan (line 211) and the docs both exclude them.
- No component tests exist for the new components. The repo tests only the pure `lib/` helpers, and those have tests.
- The unrelated line reflow in `task-list-row.tsx` (`hiddenPeople`). It's harmless formatting.

## Verdict for this half
**Ready to merge: With fixes.** Fix Important 1-4 and the docs corrections in Important 2. None of this is a data-loss or security bug, but 1 can lock the editor, 3 breaks the main use of the new picker, and 2 leaves the docs wrong about shipped behavior. The Minor items can ride the same fix wave. The two restore markers wait for the backend fix.

## Report footer
- **Skills used:** none matched. I applied the `code-reviewer.md` contract and the preloads.
- **Changes:** none. No files edited, no commits, no background tasks running.
- **Worth remembering:** no memory note saved. Every fact I found is derivable from the code or already in the ledger.

Key files, all under `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a781788112e6a2eb9/`:
- `components/task/task-external-ref.tsx`
- `components/task/task-links.tsx`
- `components/sprint/sprint-list-view.tsx`
- `app/(app)/[workspaceId]/[spaceId]/list/[listId]/_components/list-view.tsx`
- `app/actions/task-dependency.ts`
- `app/actions/sprint.ts`
- `app/(app)/[workspaceId]/layout.tsx`
- `docs/task-model.md`
- `docs/trash.md`
- `docs/permission-model.md`