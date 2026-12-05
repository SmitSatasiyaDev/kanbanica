**Verdict: With fixes.** The merged tree 39a26db should fail `pnpm typecheck` on one test fixture, and the docs have four wrong claims. All wave items and both follow-ups are otherwise addressed.

I read the diff and the merged files, and ran nothing on the host. Nothing here was run: I judged the BE and UI test and check results from their reports only, so the typecheck failure below is from reading the code, not from running tsc.

## Verdicts

| Item | Verdict | Note |
|---|---|---|
| BE 1 Activity meta, write side | ADDRESSED | `task-link-service.ts` and `task-dependency.ts` leave the names out for other-project targets. |
| BE 1 Activity meta, read side | ADDRESSED | `lib/activity-redaction.ts` runs one query per call and is wired into all three readers. It fails closed for a trashed target. |
| BE 2 Trashed duplicate original | ADDRESSED | `linkCard` filters rows with a trashed end. It deletes the caller's own stale `duplicate_of` row only after all the checks pass. |
| BE 3 Restore second conflict | ADDRESSED | `trash.ts` returns the exact string "Some tasks changed while restoring. Try again." `restoreTasks` has no other caller. |
| BE 4 Restore parameter count | ADDRESSED (Minor below) | The raw SQL binds one JSON parameter. |
| BE 5 Sidebar tie-break | ADDRESSED | Both `layout.tsx` list queries use `firstListOrder()`. |
| BE 6 `markAllSprintTasksDone` | ADDRESSED | It uses `doneStatus`, which is the same query as `doneStatusId`. |
| BE 7 `getActiveSprintView` type | ADDRESSED | The statuses gain `listId` and `role`. |
| BE 8 Link picker search in SQL | ADDRESSED | `ilike` with `%`, `_` and `\` escaped, OR `seqNumber = n`, `ne(excludeTaskId)`, access and `notDeleted()` filters kept, `limit 10`. |
| BE 9 Parallel reads | ADDRESSED | `loadLinkSummaries` uses `Promise.all`, and the list `page.tsx` loads `getAccessibleSpaceIds` alongside its other reads. |
| BE 10 CSV Type | ADDRESSED | An unknown value is a warning and imports as `task`. An epic on a subtask stays an error. The `issue type` alias is kept. |
| BE 11 `externalRef` non-string | ADDRESSED | Both `createTask`/`createSubtask` and `updateTask` return `EXTERNAL_REF_INVALID_ERROR`. |
| BE 12 Reformat revert | ADDRESSED | `list.ts` matches the 3-line form on `main`. |
| BE 13 Onboarding statuses | ADDRESSED | It uses `DEFAULT_STATUSES` from `lib/status-templates.ts`. |
| BE follow-up: search oracle | ADDRESSED | `searchableActivityMeta` strips `target_title`, `target_number` and `depends_on_task_title` for `link_*` and `dependency_*` events. Other events are still searched whole. |
| BE follow-up: `hiddenDuplicateOf` | ADDRESSED | True only for a live original in a project the viewer can't open. A trashed original gives false. `lib/mcp/server.ts` copies fields one by one, so MCP output is unchanged. |
| UI 1 `TaskExternalRef` lock | ADDRESSED | `save` uses try/catch/finally. Both `handleExternalRefSave` copies swallow a failed `load()` after a successful save. |
| UI 2 Ref editor wording | ADDRESSED | An empty draft acts as Clear. The text reads "Another task in this list already uses this ref." Errors show inline, undo works, and Escape cancels from any control in the editor. |
| UI 3 Sprint create modal | ADDRESSED | `createStatuses` filters on `createListId \|\| listId` and falls back to all statuses. |
| UI 4 Sticky group headers | ADDRESSED | The Sprint header is already outside its scroller, and the headers sit exactly at visible width, so there is nothing to slide under them. |
| UI 5 One scroller | ADDRESSED | One `@container overflow-x-auto` wrapper holds the pinned card and all groups, with the 896px floor kept. |
| UI 6 Ref chip | ADDRESSED | `hidden @md:inline-block` with truncation. |
| UI 7 `create-task-modal` | ADDRESSED | The fallback is `landingStatusOf(updated, listId)?.id ?? updated[0]?.id ?? ""`. |
| UI 8 `handleTypeChange` | ADDRESSED | `pendingType` holds the picked type until the refetch returns, in both copies. |
| UI 9 Contrast | ADDRESSED | Text uses the base-content color, and icons keep the type color. Their measurements pass. They only measured the forest theme in light and dark. |
| UI 10 Row names and 36px targets | ADDRESSED | |
| UI 11 Keyboard and touch indicators | ADDRESSED | |
| UI 12 Aligned titles | ADDRESSED | `reserveSlot` keeps the icon slot on Task rows. |
| UI 13 View-only Type | ADDRESSED | `TaskTypeSelect` shows `TaskTypeBadge withLabel` when disabled. |
| UI 14 Duplicate cue | ADDRESSED | `duplicateCue` reads the flag BE now provides. Both the visible and the hidden wording match the docs. |
| UI 15 Naming and layout | ADDRESSED | "Link a task", the Ref row in the properties card on the page, a neutral Type icon, and a different Dependencies icon. |
| UI 16 Status settings | ADDRESSED | `templateShortLabel` is computed from the template seeds, so Full workflow reads 9 statuses. |
| UI 17 Accessibility | ADDRESSED | The "…" button gets a name and focus visibility. The swatches get names and `aria-pressed`. |
| DOCS 1-6 | ADDRESSED | Each matches the code, apart from the wording problems below. |
| DOCS 7 | PARTIAL | The wrong ref text, the wrong panel layout and the wrong dependency keys are listed below. |
| DOCS 8 | ADDRESSED | `grep "CHECK AFTER" docs/` finds nothing. |

## New breakage

**Important**
1. `lib/task-duplicate-cue.test.ts:5-16`: `links()` builds a `TaskLinksView` without `hiddenDuplicateOf`. The spread of `Partial<TaskLinksView>` leaves the field optional, so tsc raises TS2322. The UI branch typechecked before BE added the field, and BE never saw this test. Fix: add `hiddenDuplicateOf: false` before `...partial`, as `lib/task-links-ui.test.ts:34` already does.
2. `docs/task-model.md:235`, `docs/bugs/2026-12-05-bug-activity-shows-hidden-task-titles.md` and its solution file, and `docs/permission-model.md:101`: they say `dependency_*` events carry `target_title` and `target_number`. They carry only `depends_on_task_title`, and link events carry `target_title` and `target_number`. The search exclusion strips all three keys. Fix: name `depends_on_task_title` for dependency rows in each place.

**Minor**
3. `lib/task-duplicate-cue.ts:7-14`: `TaskLinksWithHiddenOriginal` is now dead. The flag is required on `TaskLinksView`, so the optional shim and the "payload without the flag" test only add noise. Use `TaskLinksView` directly.
4. `lib/trash.ts` (`restoreOnce`) and `docs/trash.md:75-76`: the two Drizzle updates after the raw SQL still use `inArray(...)`, one parameter per task. The practical limit moves from about 16,000 tasks to 65,535, and the doc's "does not add one bind parameter per task" is too broad. Fix: say the raw statement binds once and the updates bind one per task, or chunk the updates.
5. `lib/activity-redaction.ts:105-113`: the helper uses `getAccessibleSpaceIds`, which leaves out archived projects. In an archived project, a same-project target loses its title in the task feed. `loadTaskLinks` adds `ctx.spaceId` to avoid this. It fails closed, and the cost is cosmetic. Fix: add the viewer's current project to the open set.
6. `components/task/task-external-ref.tsx` (`save`/`commit`): the input is `disabled` while saving, so focus is lost, and nothing refocuses it after an inline error. The `role="alert"` is announced, but the user has to click back into the field. Fix: refocus the input after an inline error.
7. `components/task/task-links.tsx` (`AddTaskLinkForm` effect): already-linked tasks are filtered out after the SQL `limit 10`. If all ten matches are already linked, the list is empty. Fix: pass the existing ids to the search and exclude them in SQL.
8. Contrast was measured only on the forest theme. The linked-count text at 4.94:1 in light has little margin on other themes.

## Cross-part mismatches

- `docs/task-model.md:206` says "Another task in this workspace already uses this ref." The code and the lead's correction say "in this list". Fix the docs.
- `docs/task-model.md:206` puts the Ref row in the properties card for "Task detail, panel and full page". The panel has no properties card, and its Ref stays under the title (`task-detail-panel.tsx:810`). Limit the claim to the full page.
- The `dependency_*` key names disagree between docs and code (Important 2 above).
- These matched: "Link a task", the 28rem chip rule, the duplicate line text (both variants), the restore error string, CSV unknown Type as a warning, and onboarding using `DEFAULT_STATUSES`. So did "Role:" shown only when it differs from the status name, and the short template label with no hard-coded number. The `hiddenLinkCount` and `hiddenCount` split also matches.
- No `SAFE_ERRORS` string changed, and `lib/mcp/` is untouched.
- The UI field `hiddenDuplicateOf` matches what BE provides.

I updated my own memory note `project-activity-meta-readers-unfiltered.md` and edited nothing else.

**Ready to release: With fixes.** Items 1 and 2 and the two wrong docs claims in the cross-part list must be fixed first. The Minor items can go in the same pass.