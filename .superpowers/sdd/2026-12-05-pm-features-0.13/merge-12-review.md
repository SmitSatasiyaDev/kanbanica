## Review: 0.12.0 merged into 0.13.0 (wt-13-merge12, 857faf8)

**Skills used:** none matched. I ran no pnpm, node, biome or tests. I read files and diffs only, so "tests pass" below is the writer's claim, not mine.

### Lost-behavior findings
None. How I checked:
- **Both-sides files.** For the files both releases touched in code, the merge's net change over the 0.13 side equals 0.12's own change over the common base. That holds for `app/actions/task.ts`, `lib/services/task-service.ts` and `lib/trash.ts`, and the diff sizes match for the three test files.
  - `app/actions/task.ts`: `redactHiddenActivityTargets` in `getTaskActivity`.
  - `lib/services/task-service.ts`: the `externalRef` type guards in `parseCreateRef` and `updateTask`.
  - `lib/trash.ts`: the JSON-list restore (one bind parameter) and the retry, on top of 0.13's `isMissingFileError` import.
  - Test files: `lib/mcp/server.test.ts` (+1), `lib/services/task-service-write.test.ts` (+35), `lib/services/task-service.test.ts` (+3).
- **0.12-only code files** (`space-activity.ts`, `workspace-overview.ts`, link service, status UI) merged without conflict. 0.13 did not touch them.
- **Activity readers.** There are seven `from(activityLog)` sites.
  - `getTaskActivity`, `getSpaceActivity` and the workspace overview feed both call `redactHiddenActivityTargets`.
  - Project search uses `searchableActivityMeta`.
  - The workspace-overview completed-this-week query reads `meta.to` internally and returns no meta.
  - `waiting-queue.ts` and `agents-overview.ts` read `meta->>'to'` and `source` in SQL only.
  - `agent-session-sweep.ts` reads no meta.
- **0.13 code.** The 0.13 waiting queue, section edits, storage-first sweeps and comment editor boolean contract sit in files 0.12 did not change. The `onSubmit` returns `Promise<boolean>` contract is present in `task-activity-feed.tsx`.
- **MCP tool count.** `lib/mcp/server.ts` has 43 `define(` calls. `lib/mcp/server.test.ts:376` and `app/api/mcp/route.test.ts:334,422` expect 43. `docs/mcp.md:263` says 40, then 43.
- **Conflict-resolved docs.**
  - `docs/task-model.md`: all 0.12 sections are present. They cover the UI picks, the Trash-link rule, the redaction paragraph, upgrade notes and the two 0.12 test rows. All 0.13 sections and both 0.13 test rows are present too.
  - `docs/permission-model.md`, `docs/agents.md` and `docs/mcp-user-guide.md` hold both releases' text.
  - The 0.12 `docs/mcp.md` edits (`hiddenCount` with blockers, the `externalRef`/`includeArchived` line, the tags rows) are present.
- **Leftovers.** No conflict markers anywhere. No `CHECK AFTER` marker in `docs/`. It remains only in three `.superpowers` ledger reports, which is fine.
- **Migrations.** `db/` is identical to both parents. The journal has 47 entries, with exactly one `0046_pm_card_model` and nothing from 0.13.

### New breakage

**Critical:** none.

**Important:** none.

**Minor**
1. `lib/services/task-description-service.ts:68-70` still says concurrent edits run one after the other "and neither loses the other's text". That is the same overclaim fix 5 removed elsewhere (two replaces of one section: the later wins). Fix: reword to "…run one after the other, so two appends both keep their text; two replaces of the same section keep the later one".
2. `docs/mcp.md:912` now reads "are applied one after the other, so two appends both keep their text, but if both replace…". It has a double "so" and a run-on. Fix: "are applied one after the other. Two appends both keep their text. If both replace the same section, the later one wins."
3. The new behavior (files of a deleted comment are hidden) is written down only in code comments. `docs/mcp.md` §5 (`get_task` / `get_attachment`) and `docs/permission-model.md` do not mention it. Fix: one sentence in `docs/mcp.md` saying a deleted comment's kept file is not listed and `get_attachment` answers "Attachment not found".
4. Not new from the merge: there is no retry that re-deletes the kept file or row of a deleted comment. Only a task purge removes it. Before the fix, someone could delete it by hand from the listing. Now nothing lists it, so it lingers. Fix, if you want it: a sweep over `comment.is_deleted` plus `task_attachment` rows through `deleteAttachmentFiles`. Otherwise record it as a known limit.
5. CI step: the writer says they ran the same vitest line, but not that the JSON file was written and the node guard ran. By my reading of Vitest's `outputFile` handling, a string `--outputFile` goes to the json reporter and the default reporter ignores it. I could not confirm that here because there is no `node_modules`. Check the first CI run's "waiting-queue pg test: N passed" log line.

### Fix verdicts
- **`listComments` for a deleted comment:** correct. `assembleComments` returns `attachments: []` when `row.isDeleted`, so `loadComments`, `loadCommentsPage` (used by `get_task`) and the web `listComments` all get it. It still builds `storage.url` for those rows, which is harmless.
- **`readAttachment`:** correct. It left-joins `comment` and returns the same "Attachment not found" as the no-access and missing cases, so nothing leaks. A task-level attachment has a null comment, so it is not affected.
- **`GET /api/tasks/:id/attachments`:** correct. The predicate is `commentId is null or comment.is_deleted = false`, and the test renders the clause.
- **`get_task` attachments:** correct. It uses the same predicate. The test assumes the attachment listing is the last query, which is fragile but fine today.
- **CI pg step:** passes. It has both reporters, and the guard (`numPassedTests < 1 || failed > 0 || pending > 0`) is untouched, so a skip still fails.
- **`storage-cleanup`:** passes. The duplicate comment line is gone and the log reads "could not delete attachment <id>; keeping its row", which suits the shared sweep. The test was written after the code, so it does not prove the old text would have failed it.
- **Concurrent-edit wording:** user guide, `docs/mcp.md`, `docs/task-model.md` (Safety bullet) and the `edit_task_description` tool text are all updated. The `docs/agents.md:292` text ("two agents appending… both keep their text") is accurate. Minors 1 and 2 above are the only leftovers.

### Verdict
**Ready, with fixes.** The merge itself is clean and loses nothing from either release. The five minors are wording and doc gaps, plus one optional cleanup sweep.

Files read are in `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-ae8f33d63bdc4ea20`. I saved one reviewer note at `~/Desktop/Projects/kanbanica/.claude/agent-memory/anthology-reviewer/project-deleted-comment-attachment-readers.md`, left uncommitted (the folder is git-ignored). No background commands are running.