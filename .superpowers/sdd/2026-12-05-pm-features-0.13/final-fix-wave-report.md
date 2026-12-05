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
