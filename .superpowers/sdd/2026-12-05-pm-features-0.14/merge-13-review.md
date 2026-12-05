**Summary:** 3a6a27d keeps every 0.12 and 0.13 change in the files I checked and every 0.14 change. The unified `doneStatus`, both redactions in all three readers, the epic search fix, migrations 0046/0047 and the 49 tools are correct. One Important gap: the new 0.14 `marked_duplicate` event leaks the original task's title. It is not a merge bug, but it is what the redaction rules from this merge were meant to cover.

I read the merge diff and compared each file against both parents and the merge base c19a00d. Nothing was run on the host. I read the implementer's test results (4715 passed, pg files passed) and did not re-run them.

## 1. Nothing lost
No lost behavior in:
- the six conflicted files
- the auto-merged files that both sides touched: `lib/mcp/server.ts`, `lib/services/task-link-service.ts`, `app/actions/workspace-overview.ts`, `components/task/task-activity-feed.tsx`, `app/actions/list.ts`

`lib/services/comment-service.ts` and `lib/trash.ts` were touched only by the 0.13 side (0.14 never changed them), so the 0.13 versions came through unchanged.

- **`app/actions/task.ts`:** the 0.12 `bulkUpdateStatus` try/catch and 0.14's `archiveTaskCore`, `webCreateResult` and `systemActorName` all survived.
- **`lib/services/task-service.ts`:**
  - The 0.12 pieces are present: the `isDeleted` attachment filter (line 1084), the `[task-status]` notify try/catch (1339), the non-string ref guards (1822, 2698) and the `deleteAttachmentFiles` cleanup (2917).
  - 0.14's `clearTrashedEpicMembers` (2907) is also present.
- **`lib/description-sections.ts`:** `findSection` and 0.12's `matched` are both in.
- **`lib/mcp/server.ts`:** the only 0.13-side change was the `edit_task_description` text, and it is in.

**Known pending, not lost by the merge:** two later commits are not in the tree.
- 0.12 commit 4de6b64 adds a `readerSpaceId` argument to `redactHiddenActivityTargets`, called from `app/actions/task.ts` (~1016) and `app/actions/space-activity.ts` (~224). It also changes the batch restore in `lib/trash.ts`.
- 0.13 commit 9f5137d (trash purge sweep).

The ledger already lists these. The 4de6b64 re-merge will conflict at the same call sites. The resolution below also covers the epic redaction and the search.

## 2. doneStatus
`lib/status-landing.ts:59-80`: one query returns `{ id, name, role }`, and `doneStatusId` delegates to it.
- `app/actions/sprint.ts:622,659-678` uses `.id` and `.name`.
- `lib/services/git-effects-service.ts:169-170` uses `.id` and `.role !== "cancelled"`.
- The tests cover the done role, the cancelled role and a null role.

## 3. Redaction
- **Readers:** exactly three read `activity_log.meta` for display: `task.ts:1007-1021`, `space-activity.ts:224,281` and `workspace-overview.ts:762,819`. Each applies the link redaction and then the epic redaction.
- **Same project list:** `actorAccessibleSpaceIds(webActor(session), …)` returns the same ids as the old `getAccessibleSpaceIds(session.user.id, …)` for a web actor. Both redactions and the search share one memoized lookup.
- **Search:** `lib/activity-redaction.ts:45-53` strips the link and dependency title keys. For `epic_changed` it strips each side's title and number unless that epic is visible.
- **Visibility rule:** the SQL in `epicIsVisibleSql` matches `loadEpicSummaries` on epic type, no parent, not trashed and the list-or-task project. The default argument still renders `task.epicId`, so `noEpicSql` is unchanged.
- **pg test:** `lib/activity-redaction.pg.test.ts` covers hidden, visible, private project opened, trashed, an empty project list, the link rule and other events searched whole. Reading the expectations against the SQL, they hold. It has no case for an epic with a parent or a non-epic id.

## 4. Migrations and tools
- **Migrations:** the journal runs idx 45, 46, 47. Snapshot ids chain fda5904f → 1215a4a2 → 8aa40270. `git diff 3febf7d 3a6a27d -- db` is empty, so 0047 is unchanged.
- **MCP tools:** `lib/mcp/server.ts` has 49 `define` calls. They are the 43 from 857faf8 plus `list_custom_fields`, `list_card_templates`, `set_custom_field`, `mark_duplicate`, `archive_task` and `unarchive_task`. The three test files assert 49.

## 5. Bug docs pair
Titles, date and files match, and the cited earlier bug doc exists. The cause and fix text is accurate. The solution's last sentence says searchable text now equals readable text. That is false for `marked_duplicate` (finding 1).

## New breakage

**Important**
1. **`marked_duplicate` leaks the original's title and number.**
   - `lib/services/duplicate-service.ts:142-152` writes `target_title` and `target_number` for the original with no same-project check.
   - `lib/activity-redaction.ts:16` (`FAMILIES`) only knows `link_` and `dependency_`. The search regex at line 53 does not match `marked_duplicate` either, because the event name has no trailing underscore.
   - `lib/activity-descriptions.ts:217` renders the title to anyone who opens the feed, and the project search matches it. A viewer without access to the original's project can read its title, or probe for it.
   - A duplicate link can span projects (`hiddenDuplicateOf` exists for that), so this is reachable.
   - Fix:
     - Write side: add the names only when the original is in the same project as `ctx` (same rule as `sameProject` in `task-link-service.ts`).
     - Read side: add a `FAMILIES` entry `{ prefix: "marked_duplicate", idKey: "duplicateOfTaskId", nameKeys: ["target_title","target_number"] }`. Change the SQL pattern to `'^(link_|dependency_|marked_duplicate$)'`, and change `familyOf` to match that name exactly. This clears the leak in all three readers and the search.
     - Add a test for each, plus a pg case.

**Minor**
2. **Own archived project.** `getAccessibleSpaceIds` leaves out archived projects. When the 4de6b64 re-merge happens, add the viewed `spaceId` to the shared `accessibleSpaceIds` closure in `space-activity.ts` and `task.ts`, not only as a third argument. That also fixes the epic redaction and the search for an epic in the reader's own archived project, which fail closed today.
3. **CI.** `.github/workflows/ci.yml:104-122` runs only the waiting-queue pg test, so `ACTIVITY_REDACTION_PG_TEST` is not run in CI. Add a step in the same pattern. The ledger already lists this under T14 for the other 0.14 pg tests.
4. **Brittle test.** `lib/services/task-service.test.ts` reads `h.wheres[length - 2]` for the attachment query. A new `getTask` read after it silently changes what the test asserts.
5. **Docs.** No text yet for the epic search rule (T13). `docs/bugs/2026-12-06-solution-…` should be softened once finding 1 is fixed.

**Verdict: Ready with fixes** (finding 1 before release; findings 2-3 can ride the 4de6b64 re-merge and T14).

**Skills used:** none matched.

**Worth remembering:** I updated my memory note `project-activity-meta-readers-unfiltered.md` (git-ignored, so use `git add -f` if you want it committed). No files other than that note were changed, and no commits were made. No background commands are running.