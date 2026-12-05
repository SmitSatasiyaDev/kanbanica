# 0.13.0 final fix wave report

Branch `wt-13-final`, from `19dfda9` (feat/pm-agent-workflow tip). No migration. No push.

## Important

### I-1 Edit-comment errors reach the user (F18)
- Change: `handleEdit` in `components/task/task-activity-feed.tsx` reads the result of `editComment`. On `{ error }` it shows `toast.error(res.error)` and returns, so the editor stays open. `setEditing(false)` and `onRefresh()` run only on success.
- Test: none. The repo's vitest config is `environment: "node"` and collects only `**/*.test.ts`, so a component handler has no harness. The server action's `{ error }` shape is already covered by the service tests.

### I-2 Inline-image sweeps are storage-first and keep the row on failure
- New `lib/storage-cleanup.ts`:
  - `isMissingFileError(err)` (moved out of `lib/trash.ts`, which now imports it): code `NotFound` counts as already deleted.
  - `deleteAttachmentFiles(rows)`: `Promise.allSettled` over `storage.delete(row.fileUrl)`, returns the ids whose delete resolved or whose object was already missing. A failure is logged with `console.error` (row id and error, never sent to a client) and its row is kept.
- `lib/storage.ts` only wraps files-sdk. The existing comment in `lib/trash.ts` says the fs and S3 deletes don't throw for a missing key and a provider may surface `NotFound`; the files-sdk source was not readable here, so that is taken from the comment, not re-checked. Either way the helper counts `NotFound` as success, so a row cannot stick on a missing object.
- Three call sites now delete only the returned ids (and skip the DB delete when none):
  - `lib/services/task-description-service.ts` (`updateTaskDescription`). The whole post-commit cleanup is also in try/catch with a log, so a cleanup throw cannot skip the activity row, the mention notices or the refresh, or make a committed edit look failed.
  - `lib/services/comment-service.ts` (`editComment`).
  - `lib/services/task-service.ts` (`updateTask`).
- `app/actions/comment.ts` `deleteComment` has the same shape but was not in the review list; left unchanged.
- Tests (written first, watched fail):
  - `comment-service.test.ts`: "a failed storage delete does not block the edit, and the row stays" (replaces the old assertion that the row was deleted), "deletes only the rows whose storage delete worked", "an already-missing storage object counts as removed".
  - `task-description-service.test.ts`: partial failure keeps only the failed row and still logs activity and refreshes; all-fail deletes no row; `NotFound` counts as removed; a throwing cleanup (`db.delete` throws) still logs activity, refreshes and returns ok.
  - `task-service-write.test.ts`: the same three cases for `updateTask`.

## Minor

### M1 Notification failures after a committed status change
- `setTaskStatus` (`lib/services/task-service.ts`): the watcher read, waiting_on_you and status fan-out are in try/catch with `console.error`. A select failure no longer skips `endWorkOnClose`, `revalidateTask`, or turns a done change into an error. The `status_changed` activity write stays outside the try.
- `bulkUpdateStatus` (`app/actions/task.ts`): the whole best-effort block (watcher and assignee reads, per-task activity rows, both bulk fan-outs) is in try/catch with `console.error`, so `revalidateList` always runs and the call still returns `{ ok: true }`.
- Tests: `task-service-write.test.ts` "a failure while notifying is logged; the committed move still reports ok and refreshes"; `task-bulk-waiting.test.ts` "a failure while notifying is logged; the committed move still reports ok and revalidates". Both failed before the change (the select error escaped).

### M2 `edit_task_description` tool text
- `lib/mcp/server.ts`: "Edits made at the same time never overwrite each other." became "Two edit_task_description calls made at the same time never overwrite each other. A full update_task or an open web editor can still replace the text."
- `docs/mcp-user-guide.md` line 104 still says "Two edits made at the same time never overwrite each other." It was not in scope; flagged for the lead.

### M4 `docs/agents.md`
- One sentence added to the "The owner is told" bullet: a watcher who is also an assignee and turned `waiting_on_you` off gets neither notice for that move.

### M6 CI runs the waiting-queue Postgres test
- `.github/workflows/ci.yml`, `migrations` job: new step after `pnpm db:migrate` runs `WAITING_QUEUE_PG_TEST=1 pnpm vitest run lib/services/waiting-queue.pg.test.ts` with that job's `DATABASE_URL` (already `postgresql://postgres:postgres@localhost:5432/kanbanica_ci`). Checked locally: the test needs only `DATABASE_URL`, no `APP_SECRET`.

## Deferred items

- `lib/notifications/create-notification.ts`: `addressesOwner` renamed `keepActor`; the comment now says mute and preference checks still apply to the kept actor. Test added: "a muted actor is dropped even with includeActorUser" (passes on the old code too: it pins existing behavior).
- Shared mention helper: `notifyCommentMentions` in `comment-service.ts`, used by `createCommentInner` (all mentions) and `editComment` (newly added mentions). Output unchanged; the existing mention tests pass untouched.
- "links new inline images" test (`comment-service.test.ts`) now renders the `and()` where clause (drizzle-orm `and`/`inArray` are spied, as in `agents-overview.test.ts`) and asserts `task_id`, `is_inline`, `comment_id is null`, and the `t1` param.
- `statusRole` casts dropped in `lib/services/task-service.ts` (`listMyTasks`) and `lib/services/agent-assignment-service.ts`: `role: r.statusRole ?? null`. Typecheck passes.
- `task-bulk-waiting.test.ts`: "through the real notification fan-out, a web mover who is an assignee gets no waiting_on_you". It swaps in the real `createBulkNotifications` and `createNotifications` (sse, push and smtp mocked) and asserts the stored `notification` rows go to `a1` only. The beforeEach now resets the two notification mocks so the swap cannot leak.
- `lib/services/waiting-queue.pg.test.ts`: `enabled` also requires `DATABASE_URL`.
- `lib/description-sections.ts`: `editSection` returns the matched heading as written (`headingText(...)` with whitespace collapsed), so "#1 Plan" stays "#1 Plan". Test "returns a matched heading as written: a leading # stays, spaces collapse" failed before the change.
- `components/my-tasks/my-tasks-view.tsx`: the "Clear search" condition is on one line and the button is re-indented.
- `.superpowers/sdd/.../task-3-report.md`: the "Known drift (F2)" bullet is struck through and marked superseded. `task-6-report.md`: the "Manual check not run" bullet is struck through and marked superseded. `task-8-report.md`: the "My Tasks (global)" CLAUDE.md block now says a task in the Waiting group leaves the other groups, so no card shows twice.

## Verification (Docker, `node:26-bookworm-slim`, own node_modules volume)

- `pnpm typecheck && pnpm lint:tokens && pnpm test && pnpm docs:check`: exit 0. 207 test files passed, 1 skipped (the pg test, off without its env var); 3887 tests passed, 1 skipped.
- Real Postgres: `postgres:17-alpine` scratch container, `pnpm db:migrate` applied, then `WAITING_QUEUE_PG_TEST=1 DATABASE_URL=... pnpm vitest run lib/services/waiting-queue.pg.test.ts`: 1 test passed.
- `pnpm build` with placeholder `DATABASE_URL`, `APP_SECRET` and `NEXT_TELEMETRY_DISABLED`, as in ci.yml: container exit 0 and Next printed its full route table (only done after a successful build). The command piped through `tail`, so the exit code alone was not trusted.
- `pnpm exec biome check` on the touched files: 151 findings, all in lines this wave did not change (baseline noise: `useImportsFirst`, `useImportType`, `noJsxPropsBind`, the `organizeImports` finding on `task-service.ts` line 1 predates this wave, and others). No finding in a changed hunk and no format finding.
- Cleanup: the scratch Postgres container, its network and the `kanbanica-13final-node-modules` volume were removed after the runs.

## Fix round 2

Source: `final-rereview-1.md`. Same branch `wt-13-final`, on top of `dd107cb`. Tests were written first and watched fail, except where noted.

1. **Editor keeps the text on a failed save (Important).** In `components/task/task-activity-feed.tsx`, `CommentEditor`'s `onSubmit` now returns `Promise<boolean>`. `handleSubmit` clears the editor and pending files only when it resolves `true`. `handleEdit`, `handleReply` and `handleNewComment` toast the `{ error }` of `editComment` / `createComment` and return `false`; on success they return `true` (`handleEdit` and `handleReply` still close the editor, `handleNewComment` still uploads files and reloads). The three over-80-character lines are wrapped. No test: there is still no component harness (vitest is node-only, `**/*.test.ts`).
2. **Post-commit row deletes are guarded.** `editComment` (`comment-service.ts`) and `updateTask` (`task-service.ts`) wrap `deleteAttachmentFiles` plus the row delete in try/catch with `console.error`, as `updateTaskDescription` does. A DB throw no longer fails the committed edit or skips the activity logs. Tests: `comment-service.test.ts` "a failing row delete after the commit is logged and the edit still succeeds" and `task-service-write.test.ts` "a failing row delete after the update is logged; the activity logs still run". Both failed before.
3. **`bulkUpdateStatus` per-task activity rows.** Each `writeActivityLog` call has its own try/catch with a log, so one failure no longer stops the other tasks or the two fan-outs. Test: `task-bulk-waiting.test.ts` "one failing activity row does not stop the other tasks or the fan-outs" (failed before: only one log call happened).
4. **`lib/storage-cleanup.ts`.** `rows.map(async (row) => storage.delete(...))`, so a synchronous throw is a per-row rejection. New `lib/storage-cleanup.test.ts` covers all-ok, a rejected row, a synchronous throw and `NotFound`. The synchronous-throw case was shown failing against the old `map` and passing now (the old line was put back temporarily to check).
5. **CI pg step cannot pass green when skipped.** The step now runs vitest with `--reporter=json --outputFile="$RUNNER_TEMP/waiting-queue-pg.json"` and a short `node -e` check that fails unless at least one test passed and none failed or were skipped. Checked locally against a scratch Postgres 17 with the same lines: flag set gives "1 passed, 0 failed, 0 skipped" and exit 0; flag unset gives vitest exit 0 (skipped) but "0 passed, 0 failed, 1 skipped" and the guard exits 1.
6. **`task-description-service.ts` comment.** It now says this function only sweeps the images its own edit dropped, and that the next full description save (`updateTask`) is what picks up a kept row. The same accuracy applies to the new comments in `editComment` (the next edit of that comment) and `updateTask`.
7. **`docs/mcp-user-guide.md:104`.** "Two `edit_task_description` calls made at the same time never overwrite each other. A full `update_task` or an open web editor can still replace the text." This matches the tool text. A grep finds no other copy of the overclaim in `docs/` or `lib/mcp/`.
8. **`deleteComment` storage-first (`app/actions/comment.ts`).** It uses `deleteAttachmentFiles` and deletes only the attachment rows whose file is gone (`inArray` on ids, not by `commentId`). A row that stays after a failed file delete still references the comment through a foreign key with no ON DELETE rule, so the hard delete would fail. In that case the comment becomes a tombstone (the same soft delete used when it has replies). New `app/actions/comment-delete.test.ts`: order (files, rows, comment), partial failure (kept row, tombstone, logged), all fail (no row deleted, tombstone), `NotFound` (counts as removed, hard delete). Design note for the lead: a tombstoned comment can keep an attachment row that points at it until a later cleanup; nothing sweeps those rows today.
9. **Final-review items M3 and M5.** The final review text is not on disk (only the ledger lines in `progress.md`), so I cannot map the numbers with certainty. Round 1 named M1, M2, M4 and M6. The ledger's "3 already done" items, which I re-checked in the code, are the likely M3 and M5:
   - `waiting_on_you` trigger defaults: already present in `lib/notifications/types.ts` (trigger constant line 33; listed at line 58 for the email default; not in `OPT_IN_TRIGGERS`, so in-app and push are on).
   - My Tasks group header focus ring: already present at `components/my-tasks/my-tasks-view.tsx:515` (`focus-visible:ring-2 focus-visible:ring-base-content ...`).
   - Refuse a non-document body before `editComment` with `keepImages`: already done at `lib/mcp/server.ts:2013-2025` (`COMMENT_TEXT_ERROR` before the call).
   If the lead's M3 and M5 are other items, tell me which and I will fix them.

Verification (Docker, own node_modules volume, removed afterwards): `pnpm typecheck && pnpm lint:tokens && pnpm test && pnpm docs:check` exit 0; 209 test files passed and 1 skipped, 3898 tests passed and 1 skipped (the pg test). The pg test passes on a real Postgres 17 after `pnpm db:migrate` (see item 5). Biome on the touched files: no finding in a changed hunk; the new test files carry only the repo's usual `useImportsFirst` baseline pattern. `pnpm build` was not re-run: this round changed no build-affecting config, and the production edits are typechecked.
