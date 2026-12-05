# Merge step report: 0.12.0 into 0.13.0 (wt-13-merge12)

Branch `wt-13-merge12` = `feat/pm-agent-workflow` (dedb63c) + `feat/pm-card-model` (39a26db), plus the merge-step fixes. Not pushed.

## Commits

- 7efe9f5 Merge branch 'feat/pm-card-model' into wt-13-merge12 (conflicts resolved; the `docs/mcp-user-guide.md` wording fix is inside it)
- 8f678c1 test(links): add hiddenDuplicateOf to the duplicate-cue fixture
- 01a11a3 fix(attachments): hide the files of a deleted comment
- 57b3ec0 chore: CI pg-test failure text, storage-cleanup comment and log text
- one more commit adds this report

## Conflicts

| File | Resolution |
|---|---|
| `.claude/agent-memory/anthology-ui-designer/reference-local-app-browser-check.md` | Kept both bodies (0.13's paragraph, then 0.12's paragraph with the overlay quirks). The frontmatter description names both topics. |
| `docs/agents.md` (card model tools section) | Took 0.12's bullet (five write tools count against `mcp:write`; `set_task_tags` with `createMissing` also counts against `mcp:create`; `list_tasks` with `agentAssigneeId: "me"` fails closed). Added "and the 300-an-hour create cap" from 0.13. |
| `docs/mcp-user-guide.md` | Kept 0.13's block (`edit_task_description` paragraph, pointer paragraph, Limits with subtasks, tags, hourly cap, refused calls count). Dropped 0.12's shorter Limits paragraph, which 0.13's text supersedes. Fix 5 applied here (below). |
| `docs/permission-model.md` | Kept 0.13's two new bullets (editing a comment, editing a description in parts) and 0.12's newer Links bullet (hidden-link counts, activity-row rules). |
| `docs/task-model.md` | 0.12 base. Re-applied 0.13: the status line, the `waiting_on_owner` section, the `status_changed` and `description_updated` rows, the "Every write by a non-web actor" paragraph with `waiting_on_you`, the "Description edits" and "Quiet create" sections, the test rows, the "Not in 0.12.0" line. Kept 0.12's link/dependency redaction paragraph before them. `grep CHECK AFTER docs/` finds nothing. |

Auto-merged without conflict and checked: `lib/mcp/server.ts` has 43 `define(` calls; `lib/mcp/server.test.ts` and `app/api/mcp/route.test.ts` expect 43; `docs/mcp.md` says 40, then 43. Redaction: `redactHiddenActivityTargets` is called in `getTaskActivity` (`app/actions/task.ts`), `getSpaceActivity` (with `searchableActivityMeta` for search) and the workspace overview. The other `activity_log` readers (`lib/services/waiting-queue.ts`, `lib/services/agents-overview.ts`) read only `meta->>'to'` and `source` inside SQL and return no meta.

Migrations: `pnpm db:generate` reports "No schema changes, nothing to migrate".

## Fixes

1. `listComments` returns `attachments: []` for a deleted comment. Test: `lib/services/comment-service.test.ts`, "returns no attachments for a deleted comment, even when a row is kept" (failed first: c1 returned `["a1"]`). The change is in `assembleComments`, so `loadComments` and `loadCommentsPage` (used by `get_task`) get it too.
2. `readAttachment` answers "Attachment not found" (no name, no size) for a file whose comment is deleted: left join on `comment`, check `comment.isDeleted`. Tests in `lib/services/attachment-service.test.ts` (deleted comment refused, live comment still read); the deleted case failed first. `GET /api/tasks/:taskId/attachments` omits those rows: left join plus `comment_id is null or comment.is_deleted = false`. New `app/api/tasks/[taskId]/attachments/route.test.ts` renders the where clause with `PgDialect` and checks it (failed first).
3. `.github/workflows/ci.yml`: the waiting-queue pg step runs `--reporter=default --reporter=json --outputFile=...`; the skip guard is untouched. Checked by running the same vitest line against postgres:16 (passes, prints the default report).
4. `lib/storage-cleanup.ts`: duplicate comment line removed; the log reads "could not delete attachment <id>; keeping its row". Test added in `lib/storage-cleanup.test.ts`. I wrote this test after the code change, so I did not watch it fail.
5. `docs/mcp-user-guide.md`: dedb63c had already scoped the sentence to `edit_task_description` calls, but "never overwrite each other" still overclaims (two replaces of one section: the later wins). It now reads "applied one after the other, so two appends both keep their text, but if both replace the same section the later one wins." The same sentence is in the `edit_task_description` tool description (`lib/mcp/server.ts`) and in `docs/mcp.md` (the row-lock paragraph). I left both, because the list names only the user guide.

Also: the `lib/task-duplicate-cue.test.ts` fixture got `hiddenDuplicateOf: false` before `...partial`, nothing else (the known 39a26db typecheck error, per the lead's note).

## Checks (remote host, node:26 container)

- `pnpm typecheck`: clean after the fixture fix. Before it, one error in `lib/task-duplicate-cue.test.ts` (present on 39a26db).
- `pnpm lint:tokens`: clean.
- `pnpm docs:check`: README in sync.
- `pnpm test`: 217 files passed, 1 skipped (the pg test, which needs its flag); 4004 tests passed, 1 skipped.
- Opt-in pg test (`WAITING_QUEUE_PG_TEST=1`, the only `*_PG_TEST` in the tree) against a throwaway postgres:16 after `pnpm db:migrate`: 1 passed.
- `pnpm db:generate`: "No schema changes".
- Cleanup: container and network removed on the host; remote copy cleaned with `--clean`.

## Concerns

- `get_task` (`lib/services/task-service.ts`, the attachment summary query near line 1030) still lists every attachment of the task, including the kept file of a deleted comment, and `get_attachment` now refuses it. The same predicate would fix it. Not done: outside the list.
- `/api/files/[...key]` serves a kept file by key to anyone who can view the task; unchanged.
- The `edit_task_description` tool text and `docs/mcp.md` still say concurrent edits never overwrite / neither loses the other's text (see fix 5). Resolved in "Follow-ups".

## Follow-ups

1. `get_task` (`getTask` in `lib/services/task-service.ts`) omits the attachments of a deleted comment: left join on `comment` with `comment_id is null or comment.is_deleted = false`, the same predicate as `readAttachment` and the web attachments route. Test: `lib/services/task-service.test.ts`, "leaves out the attachments of a deleted comment, as get_attachment does" (renders the where clause; failed first on the missing `comment_id is null` guard).
2. The `edit_task_description` tool description (`lib/mcp/server.ts`), `docs/mcp.md` (row-lock bullet) and `docs/task-model.md` (Safety bullet, found by grep) now use the user-guide wording: applied one after the other, two appends both keep their text, two replaces of the same section: the later one wins. No test pinned the old text.
3. Ruling, no change: `/api/files/[...key]` keeps serving by key. The key is unguessable and the viewer could already open the task.

Checks (remote host): `pnpm typecheck`, `pnpm lint:tokens`, `pnpm docs:check` clean; `pnpm test` 217 files passed, 1 skipped; 4005 tests passed, 1 skipped. Remote copy cleaned.

## Follow-ups 2 (merge review minors)

1. `lib/services/task-description-service.ts` comment now says two appends both keep their text and two replaces of one section keep the later one.
2. `docs/mcp.md` row-lock bullet reworded as the lead specified.
3. `docs/mcp.md` §5.1 notes: new bullet "Files of a deleted comment": `get_task` does not list the kept file, `get_attachment` answers "Attachment not found", the daily job retries.
4. The daily `trash.auto-purge` job now retries kept files of deleted comments. New `lib/deleted-comment-attachments.ts` (`sweepDeletedCommentAttachments`): selects up to 500 `task_attachment` rows (ordered by id) whose comment `is_deleted` and whose task is not trashed, runs them through `deleteAttachmentFiles` (`lib/storage-cleanup.ts`, storage first), deletes only the rows whose file is gone, returns `{ found, removed, kept }`. `handleTrashAutoPurge` calls it after the trash purge, logs the counts only, and catches a failure so it never fails the job. Tests: `lib/deleted-comment-attachments.test.ts` (where clause rendered with `PgDialect`, batch size, files before rows, kept row on a failed delete, nothing to do) and two new cases in `lib/worker/handlers/trash-auto-purge.test.ts`; both files failed first. `docs/trash.md` describes it next to the auto-purge job.
   - Limits: a row whose file never deletes stays at the front of the id order each run, so more than 500 permanently failing rows would starve the rest. The shared helper logs the attachment id and the storage error on a failed delete (it did before); the sweep itself logs counts only.

Checks (remote host): typecheck, `pnpm lint:tokens`, `pnpm docs:check` clean; `pnpm test` 218 files passed, 1 skipped; 4013 tests passed, 1 skipped. Remote copy cleaned.
