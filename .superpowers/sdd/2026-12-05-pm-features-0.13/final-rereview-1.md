## Findings verdict

I read the diff and the fix report. The final review text is not on disk, so I checked against the ledger lines in `progress.md` (35-37) and the report. The report is in the fix worktree, not W.

| Item | Verdict | Notes |
|---|---|---|
| I-1 web comment-edit failure (F18) | PARTIAL | The toast now shows. The text is still lost (see Important below). |
| I-2 storage-first sweeps | ADDRESSED | Details follow the table. |
| M1 notify failures after commit | ADDRESSED | Details follow the table. |
| M2 tool text | PARTIAL | The `lib/mcp/server.ts` wording is fixed. `docs/mcp-user-guide.md:104` still says "Two edits made at the same time never overwrite each other." The ledger sends that and `deleteComment` to the merge step. |
| M4 `docs/agents.md` | ADDRESSED | The watcher-and-assignee sentence is accurate. Both are in `waitingIds`, so with `waiting_on_you` off they get neither notice. |
| M6 CI pg test | ADDRESSED | Details follow the table. |
| M3, M5 | UNKNOWN | The report names only M1, M2, M4 and M6. I can't map M3 and M5 without the review text. The lead should confirm they are among the "3 already done". |
| T1 `keepActor` rename plus muted-actor test | ADDRESSED | |
| T2 `statusRole` casts dropped | ADDRESSED | |
| T2 bulk test through the real fan-out | ADDRESSED | |
| T2 `waiting_on_you` defaults | ADDRESSED | The report doesn't mention it. I checked `lib/notifications/types.ts`: email is on (line 58), in-app and push are on (not in `OPT_IN_TRIGGERS`), sound is off, and the settings label exists. |
| T2 wrap `setTaskStatus` post-commit block | ADDRESSED | Details follow the table. |
| T3 pg test also needs `DATABASE_URL`; stale bullet struck | ADDRESSED | |
| T4 raw heading text | ADDRESSED | `editSection` returns `headingText(...)` with whitespace collapsed. The test covers `#1   Plan`. |
| T5 shared mention helper | ADDRESSED | The helper recomputes the same strings as `createCommentInner`, so output is unchanged. |
| T5 pin the `taskId` scope | ADDRESSED | The test renders the `and()` clause and checks `task_id`, `is_inline`, `comment_id is null` and `t1`. |
| T6 stale "Manual check" bullet struck | ADDRESSED | |
| T7 header focus ring | ADDRESSED | It was already present at `my-tasks-view.tsx:515`. |
| T7 one-line "Clear search" | ADDRESSED | |
| T8 F18 toast | PARTIAL | Same as I-1. |

- **I-2:**
  - `lib/storage-cleanup.ts` treats `NotFound` as removed, and a failed delete keeps its row.
  - `updateTaskDescription`, `editComment` and `updateTask` delete only the returned ids.
  - `updateTaskDescription` also wraps its cleanup in try/catch, so the activity row, mentions and refresh still run.
  - Tests cover partial failure, all fail and `NotFound` at all three sites.
  - A kept row is retried by the next `updateTask` or `editComment` sweep, which re-selects by the same predicate.
  - The `NotFound` code is taken from the old `lib/trash.ts` comment. The files-sdk source was not checked, but treating it as success cannot leave a row stuck.
- **M1:**
  - `setTaskStatus` wraps the watcher read, assignee read and both fan-outs. `status_changed` and the old-status read stay outside the try, as intended.
  - `bulkUpdateStatus` wraps its whole best-effort block, so `revalidateList` always runs.
  - Both new tests fail on the old code, per the report.
- **M6:**
  - The step sits in the `migrations` job after `pnpm db:migrate`, with the same `DATABASE_URL`, and the flag is set inline.
  - The `check` job's `pnpm test` has neither variable, so the suite stays skipped there.
  - `lib/db` imports with dev defaults and connects lazily, so collection is safe.
  - The test cleans up its own `wqpg-` rows before `pnpm db:generate` runs.
  - Gating on flag AND `DATABASE_URL` is correct.

## New breakage

**Important**
- `components/task/task-activity-feed.tsx:892-899` (`handleEdit`) with `CommentEditor.handleSubmit` (about line 454):
  - `handleEdit` returns early after `toast.error`. `handleSubmit` then runs `await onSubmit(...)` and continues to `editor.commands.clearContent()`, `setPendingFiles([])` and `setEditorEmpty(true)`.
  - On a failed edit, such as "Comment not found" or a refused body, the user sees the toast but the editor is empty and still open. The report claims "the editor stays open", but the text is gone.
  - Fix idea: have `onSubmit` throw after the toast, with a catch in `handleSubmit` that skips the clear. Or let `onSubmit` return a boolean and clear only on success.
  - No test covers this, because there is no component harness.

**Minor**
- `lib/services/comment-service.ts` (the `db.delete` after `deleteAttachmentFiles` in `editComment`) and `lib/services/task-service.ts` (the same in `updateTask`): both run after commit and are not guarded. A DB throw there fails an already-committed edit and skips the activity logs in `updateTask`. `updateTaskDescription` got the try/catch and these two did not. The failure existed before this wave, but the new helper makes it easy to wrap.
- `app/actions/task.ts` (the new try in `bulkUpdateStatus`): the per-task `writeActivityLog` runs inside the loop. One failure now stops the remaining activity rows and both fan-outs, where before it threw. Fix idea: catch per task.
- `lib/storage-cleanup.ts:47`: `rows.map((row) => storage.delete(...))` would reject the whole helper if `storage.delete` ever threw synchronously. Fix idea: `rows.map(async (row) => storage.delete(...))`.
- `.github/workflows/ci.yml` (the new step): if the flag or `DATABASE_URL` is ever dropped, the suite skips and the step passes green. Nothing detects that.
- `lib/services/task-description-service.ts` (the comment "leaves the row for a later cleanup"): the next full `updateTask` sweep picks a kept row up, but `updateTaskDescription` only ever sweeps ids dropped in that edit. The comment overstates the retry.

## Out-of-scope observations

- `app/actions/comment.ts` `deleteComment` still swallows the storage error and then deletes the rows (not storage-first). It is not in this diff, and the ledger sends it to the merge step.
- `handleReply` and `handleNewComment` ignore `createComment`'s `{ error }` result, the same silent-failure class as I-1.
- The `updateTask` sweep deletes any inline attachment that is unreferenced and has no comment, which includes an image uploaded but not yet saved. This is not new.
- The `handleEdit` line is over 80 characters. The report says biome found nothing in changed hunks.

**Verdict: with fixes.** There is 0 Critical and 1 Important. The Important is I-1: the editor clears the user's text on a failed edit. The `docs/mcp-user-guide.md:104` fix and the `deleteComment` order are still owed in the merge step. The rest is addressed.

I saved one memory note: `~/Desktop/Projects/kanbanica/.claude/agent-memory/anthology-reviewer/project-comment-editor-clears-on-resolve.md`. It is git-ignored, so it needs `git add -f` if you want it committed. I ran no commands on the host beyond `git show` and `grep`, started no background processes, and edited no repo files.