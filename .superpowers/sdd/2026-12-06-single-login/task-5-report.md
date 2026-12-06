# Task 5 report: Workspaces list and detail, force delete fix

Branch `wt-15-task5`, base `91ee9e0` (origin/main). Status: done.

## Files

Created:
- `app/(orbit)/orbit/workspaces/page.tsx` (`requireAdmin()`, title "Workspaces", renders `OrbitWorkspacesList`).
- `app/(orbit)/orbit/workspaces/[id]/page.tsx` (`requireAdmin()`, title "Workspace", renders `OrbitWorkspaceDetail`).
- `components/orbit/workspaces/orbit-workspaces-list.tsx`, `orbit-workspace-detail.tsx`.
- `components/orbit/workspaces/force-delete.ts` and `force-delete.test.ts`.
- `components/orbit/workspaces/task-2-standins.tsx` (see SWAP list).

Modified (Ruling L3):
- `app/api/admin/workspaces/[id]/route.ts`
- `app/api/admin/workspaces/[id]/route.test.ts`

## Interfaces exported

- `canForceDelete(typed: string, name: string): boolean`: exact match, no trimming, false for an empty name.
- `OrbitWorkspacesList()`, `OrbitWorkspaceDetail({ id })`.

## Force delete fix (L3)

- DELETE now selects every `task_attachment.file_url` of the workspace (join on `task.workspace_id`, so trashed tasks and inline images are included, with no large `IN` list) and deletes those files from storage before the workspace row. A failed delete is logged by count (no keys, no secrets) and does not stop the delete; a missing file is not counted as a failure. This is the same best-effort behavior as `deleteStorageForTasks` and the existing agent avatar sweep.
- The notice email HTML escapes the workspace name and the reason (`& < > " '`). The text part keeps the raw name.
- Select order in the handler: workspace, creator email, task files, agent images. `queueWorkspace` in the test mirrors it.
- Tests added: task files deleted before workspace rows (order asserted, with agent avatars after), a failing task file still lets the delete finish, name and reason escaped in html while the text part is raw. The four existing tests still pass.

## Tests (Docker, `node:26-bookworm-slim`)

- Red first: `pnpm vitest run components/orbit/workspaces app/api/admin/workspaces` failed (missing module, 4 route tests).
- Green: `pnpm vitest run components/orbit/workspaces app/api/admin/workspaces` gave 2 files, 8 tests passed.
- `pnpm typecheck` clean, `pnpm lint:tokens` clean.
- `pnpm exec biome check` on touched files: formatting clean. Remaining findings are the repo's baseline rules (`noJsxPropsBind`, `useImportType` on `NextRequest`, `useImportsFirst` in the test file), the same ones the existing files already have.
- Full `pnpm test` not run (CI does).

## Render check (BrowserOS Neo, throwaway stack in Docker, torn down)

Seeded 63 workspaces, one with an owner row for a missing user, one with HTML in its name, one `DELETING`.
- List at 1440 light and 390 dark: Name link with slug, Owner link to `/orbit/users/[id]` (plain id when the owner is gone), Status badge, Created.
- Pagination: "Page 1 of 2" to "Page 2 of 2" shows 13 rows. Search "Acme" gives 1 total and no pager; a no-match search gives "No workspaces found". Found and fixed a bug: clearing the search returned to the old page number. Now the page resets in the render step when the debounced query changes. Rechecked: clear returns to page 1.
- Detail at 1440 light and 390 dark: stat cards "Projects" / "Tasks" / "Comments", Members table, owner and member names link to `/orbit/users/[userId]`, invited email-only row shows "—".
- Force delete: the button is disabled for "acme" and "Acme ", enabled for "Acme". Confirming lands on `/orbit/workspaces` with 62 total. The workspace row is gone, and the audit row `workspace_force_deleted` was written.
- Unknown id shows the "Not found." load error with a Reload button.

## SWAP stand-ins (list for the lead)

- `components/orbit/workspaces/task-2-standins.tsx` holds `orbitFetcher`, `OrbitFetchError`, `orbitLoadErrorMessage`, `OrbitLoadError`, `OrbitPagination` (the `onPageChange` form only), coded to the plan's signatures. After Task 2 merges: delete this file and import the real ones in the list and detail components (two import lines each; the `// SWAP(task-2)` comments mark them).
- `orbit-workspaces-list.tsx` and `orbit-workspace-detail.tsx` import `OrbitPageHeader` from `@/components/admin/orbit-page-header` (exists on base). Task 2 moves it, so change both imports to `@/components/orbit/orbit-page-header`.

## Deviations and concerns

- Escaped `reason` as well as the name (same line of HTML; the admin route accepts any string).
- Channel message attachments (`channel_message_attachment.file_url`) are still not deleted on force delete. L3 names task attachments and inline images only, so I left it. Worth a follow-up card.
- On the list, `useDebouncedSearch` ignores queries under 2 characters (existing hook behavior), so a one-letter search shows everything.
- Brief step 4 lists `pnpm test`; skipped per dispatch-common (CI runs it).

## For the docs task (Task 8)

- Bug pair `workspace-force-delete-leaves-files-and-unescaped-name`: symptom (files stay in storage after a workspace force delete; name injected into the notice email HTML), root cause (the cascade removes `task_attachment` rows, the only holders of storage keys; unescaped template string), fix (files first, then rows; `escapeHtml` on name and reason), files above.
- Copy on the pages: Projects (not Spaces), "Force delete", "Delete this workspace?", "Delete workspace".

## Fix round 1

Merged `origin/feat/single-login` (6c25612) into `wt-15-task5`.

- Stand-ins removed: `task-2-standins.tsx` is deleted. The list and detail components now import `orbitFetcher` (`@/components/orbit/orbit-fetcher`), `OrbitLoadError`, `OrbitPagination` (`onPageChange` form) and `OrbitPageHeader` (`@/components/orbit/orbit-page-header`). No `SWAP(task-2)` marker is left (the "SWAP stand-ins" and "channel attachments" notes above are superseded by this round).
- Channel files (owner's "nothing deferred" rule): the DELETE handler now also selects `channel_message_attachment.file_url` (joined through `channel_message` and `channel` on `channel.workspace_id`) and deletes those files from storage before the workspace row, log-and-continue like the task files. Task and channel file deletes share one local helper, `deleteFilesBestEffort` (a missing file counts as deleted; failures are logged by count, never keys). Select order is now: workspace, creator, task files, channel files, agent images; `queueWorkspace` in the test has a fourth `channelFiles` parameter in that position.
- New tests (written first, red for 5 tests on the new select order, then green): "deletes the channel message attachment files before the workspace rows" (asserts task files, channel files, agent avatars, then the workspace row, in that order) and "still deletes the workspace when a channel file cannot be deleted".
- Checks in Docker: `pnpm vitest run components/orbit app/api/admin/workspaces "app/(orbit)" app/legacy-admin-removed.test.ts app/admin-console-links.test.ts` gave 7 files, 30 tests passed; after the last format edit, `app/api/admin/workspaces` gave 9 tests passed. `pnpm typecheck` and `pnpm lint:tokens` clean; `biome format` clean on touched files.
- Not re-rendered in the browser: the pages only swapped to the real shared pieces (the real pagination adds `mt-4` and `justify-between`). The lead's integration check should glance at the list pager.
- Docs task: the bug pair should also say that channel message attachment files were left in storage.

## Fix round 2

Merged `origin/feat/single-login` (now with Task 6) first. Handler order is now: admin check, parse body (`body?.reason`, a JSON `null` body no longer crashes), 404, name check, creator email, file selects, storage deletes, audit, workspace row, notice email.

1. **Server confirms the name (Important 1).** The client sends `confirmName`. The route requires a string that passes `canForceDelete(confirmName, ws.name)` (the same exact rule) and otherwise answers 400 `{ error: "Type the workspace name to confirm." }` before the audit, the storage and the delete. Tests: no name, wrong case, trailing space, empty, non-string, and a JSON null body all answer 400 with audit, storage and email untouched; the exact name deletes; an unknown workspace still answers 404.
2. **Storage failure answers 502 (Important 2, lead ruling).** If any file delete fails (NotFound counts as deleted), the handler answers 502 `{ error: "Some files could not be deleted. Try again." }` and keeps every row, so a retry finds the keys. The audit row is now written after storage succeeds, so a retried delete does not log "force deleted" twice. Tests: a failing avatar, task file and channel file each give 502 with no workspace delete, audit or email; every file is still tried; NotFound counts as deleted; a synchronous throw counts as a failure.
3. **Scoped selects proven (Important 3).** The route test mock now records each select's where and join conditions, and the tests render them with `PgDialect`: the task select's where has only `task.workspace_id = $1` with param `ws-1` and no `deleted_at` anywhere (trashed tasks' files are included); the channel select binds `ws-1` and `channels/ws-1/%`. I also ran the real selects against postgres:16 with two workspaces, a trashed task and channel files: only workspace 1's live and trashed task files and its channel file came back, nothing from workspace 2.
4. **Channel attachment FK (Minor 4): it is a bug.** On a migrated postgres:16, `channel_message_attachment.message_id` has `FOREIGN KEY ... REFERENCES channel_message(id) ON DELETE CASCADE`, and inserting `message_id = 'pending'` fails with `violates foreign key constraint "channel_message_attachment_message_id_channel_message_id_fk"`. So `POST /api/channel-attachments` has always stored the file and then thrown on the insert: the user sees a 500 and the file stays in storage with no row.
   - Done: the route now catches the insert failure, deletes the stored file (a failed cleanup is logged and does not change the answer), and returns 500 `{ error: "Couldn't upload this file." }`. Tests cover a saved row, a failed insert (file deleted by its key), and a failed insert plus a failed cleanup.
   - Done: force delete also finds channel attachment rows with no message, by key prefix `channels/<workspaceId>/` (left joins, `or(...)`).
   - Not done, needs a ruling: making the pending-row flow work. The flow needs `message_id` to be nullable (or a pending row that satisfies the FK), which is a schema change and migration. Ruling 1 says 0.15.0 has no migration. The alternative without a migration is a larger redesign (the upload route returns a signed token, and `sendChannelMessage` inserts the rows with the message). Until then, channel attachments cannot be uploaded at all, but they no longer leave orphan files. Task 8 bug pair: symptom "channel attachment upload fails with a 500 and leaves the file in storage"; root cause "FK on `message_id` rejects the placeholder `pending` row; the upload had no cleanup path".
   - Remaining by nature: files that earlier failed uploads already left under `channels/<workspaceId>/` have no row, so no row sweep finds them.
5. **Minors 5 to 7.** `body?.reason` done. Agent avatars now go through the same `deleteFiles` helper (async callback, counted, 502 on failure). The confirm dialog uses `DialogDescription`. Deletes run in batches of 50 (a test asserts at most 50 in flight for 120 files).
6. **Memory note (Minor 8).** `project-workspace-force-delete-route-test-order.md` is replaced with the new order and rules.

Checks in Docker: `pnpm vitest run app/api/channel-attachments app/api/admin components/orbit "app/(orbit)" app/legacy-admin-removed.test.ts app/admin-console-links.test.ts` gave 10 files, 61 tests passed (red first: 13 route tests and 2 channel-attachment tests failed before the code). `pnpm typecheck` and `pnpm lint:tokens` clean; `biome format` clean on touched files. I ran `biome format --write` on four of my own files. The temporary postgres container and network are removed.

(Round 3 below supersedes the "Not done, needs a ruling" part of finding 4: the pending flow now works, with migration 0048.)

Docs task: CLAUDE.md "Trash" says deleting a workspace is a hard cascade. It should say workspace force delete requires the typed name (400 otherwise), deletes task, channel and agent files first, and answers 502 and keeps the workspace if any file cannot be deleted.

## Fix round 3

Lead ruling: channel attachments are fixed properly in 0.15.0 with one migration (overrides plan Ruling 1).

**Changes**
- **Schema and migration 0048.** `channel_message_attachment.message_id` is nullable (FK to `channel_message(id)` kept, `ON DELETE CASCADE`). `db/migrations/0048_channel_attachment_pending.sql` has three statements: `SET LOCAL lock_timeout = '5s';`, `DELETE ... WHERE "message_id" = 'pending'` (a safety net; none can exist, the FK refused them), then `ALTER COLUMN "message_id" DROP NOT NULL`. Snapshot and journal are in sync: `pnpm db:generate` reports "No schema changes" twice in a row. A static test (`db/migrations/channel-attachment-pending-migration.test.ts`) pins the three statements, the kept FK and the nullable column.
- **Upload route** (`app/api/channel-attachments/route.ts`): inserts `messageId: null`. The checks (session, rate limit, workspace membership, size, MIME) and the storage-first cleanup on insert failure from round 2 are unchanged. The table has no channel or workspace column, so there is no channel check at upload time (none existed before).
- **`sendChannelMessage`** (`app/actions/channel.ts`): links only rows with `id IN (...)`, `uploaded_by = caller`, `message_id IS NULL` and `file_url LIKE 'channels/<workspaceId>/%'`. The table has no workspace column; the upload route puts the workspace id in the key, so the key prefix is the workspace check (a file uploaded for another workspace cannot be linked). The channel is not recorded at upload, so it cannot be checked. `getChannelMessages` got a null guard for the type only; `lib/file-access.ts` already handled an unsent row (both joins null, only the uploader may read it), so only its comment changed.
- **Sweep** (`lib/unsent-channel-attachments.ts`, `sweepUnsentChannelAttachments`): rows with `message_id IS NULL` older than 24 h, read in batches of 500 by id (a kept row is not re-read in the same run) inside a transaction with `FOR UPDATE SKIP LOCKED`, files first through `deleteAttachmentFiles`, then only the rows whose file is gone. The lock means a send that links a row at the same moment waits and then finds it gone, rather than linking a row whose file was deleted. `handleTrashAutoPurge` runs it after the comment sweep, in its own try/catch (a failure is logged and never fails the job); the log line `[trash-auto-purge] unsent channel uploads` has counts only.
- **Force delete**: unchanged from round 2. The key-prefix fallback is the cleanest way to reach unsent rows (no workspace column), and the round 2 test already pins it.

**Tests** (red first: the migration test, route `messageId: null`, link-step, sweep and handler tests failed before the code)
- Unit: migration static test, upload route (null message id; cleanup on failed insert), link step (renders the where: id, uploader, `is null`, `like`, params `["att-V","u1","channels/ws-1/%"]`), sweep (where and params, lock, files before rows, partial removal, keyset batches, nothing stale), handler (sweep runs, logs counts only, a failure does not stop the comment sweep or fail the job).
- Opt-in Postgres test `lib/channel-attachments.pg.test.ts`, gated by `CHANNEL_ATTACHMENT_PG_TEST=1` plus `DATABASE_URL`: the real upload route saves a null row, `sendChannelMessage` links it (and does not link another user's row or another workspace's key), `getChannelMessages` returns it, the FK still rejects a bogus message id, and the sweep deletes a stale unsent row (storage delete called with its key) while keeping a young unsent row and an old sent row. It passed twice in a row on postgres:16 after `pnpm db:migrate` (also passes with no `APP_SECRET`). CI step "Run the channel-attachment test against the migrated database" is in `.github/workflows/ci.yml` after the git-effects step, with the same JSON-report skip guard.
- Docker: 100 files, 953 tests passed (`app/actions`, `app/api`, `lib/worker`, `lib/file-access`, `db/migrations`, `components/orbit`, `(orbit)`, the two admin-console tests and the new sweep test); `pnpm typecheck` and `pnpm lint:tokens` clean; `biome format` clean on touched files.

**Render check** (BrowserOS Neo, throwaway dev stack in Docker on a fresh migrated postgres:16, torn down): in a channel I attached an SVG image and a text file. Both chips showed (the image with a thumbnail, which also proves the unsent-row read path), the DB showed two rows with `message_id` null, the app log showed two `POST /api/channel-attachments 200`. After sending "with two files" the message showed the image (loads, 120 px wide) and the `notes.txt` file card, and both rows were linked to the message. Mobile (390) light also fine. Observation, not changed: in the light theme the file card's name looks faint (existing channel message styling).

**For Task 8 (bug pair `channel-attachment-upload-fails-on-foreign-key`)**
- Symptom: attaching a file in a channel failed with a 500 and the file stayed in storage with no row. Channel attachments never worked since the `channel_message_attachment` table was created.
- Root cause: the upload inserted `message_id = 'pending'` as a placeholder, but `message_id` was `NOT NULL` with an FK to `channel_message(id)`, so Postgres rejected the insert after the file was stored. Nothing deleted the file, and no row held its key.
- Fix: migration 0048 makes `message_id` nullable; the upload saves null, the send links null rows (own, same workspace), the upload route deletes the file if the insert fails, and a daily sweep deletes uploads never sent after 24 h. Force delete now also removes channel files (and unsent ones, by key prefix).
- Known limit: files that failed uploads left in storage before this fix have no row, so no sweep can find them.

**DEPLOYMENT note (Task 8)**
- Release 0.15.0 now carries migration 0048 (`0048_channel_attachment_pending`): one `ALTER COLUMN ... DROP NOT NULL` on `channel_message_attachment` (a metadata-only change, quick), a `lock_timeout` of 5 s, and a no-op `DELETE` of `'pending'` rows. It needs no backfill and no downtime. The 0.15.0 `git diff --stat main -- db/` check is no longer empty by design.
- The existing `trash.auto-purge` daily job now also deletes unsent channel uploads older than 24 h (files first). Nothing to configure; the log shows counts.
- CLAUDE.md "Database" or "File Uploads" could mention: a channel upload is saved with `message_id` null until the message is sent, and the daily sweep removes it after 24 h.

## Fix round 4

Merged `origin/feat/single-login` twice (before and after the work; the second merge brought Task 3, Task 4 and the Orbit shell fix wave). The only conflict was `.github/workflows/ci.yml` (both sides added a pg step): both steps are kept. `components/orbit/workspaces/orbit-workspace-detail.tsx` merged cleanly: the fix wave's `StatBlock`, back link, `OrbitTableScroll` and `formatCount` are there together with my `confirmName` in the delete body and the `DialogDescription`.

**Changes by item**
1. **Channel select scoping.** `lib/workspace-storage.test.ts` now renders the channel select's where as exactly `("channel"."workspace_id" = $1 or "channel_message_attachment"."file_url" like $2)` with params `["ws-1","channels/ws-1/%"]` (an `and` would fail), and both left-join conditions (`message_id = channel_message.id`, `channel_message.channel_id = channel.id`, kinds `leftJoin`). The task select proof (only `ws-1`, no `deleted_at`, inner join on `task_id`) moved there too.
2. **`deleteChannelMessage`** (`app/actions/channel.ts`): marks the message deleted first (so readers refuse it at once), then selects its attachment rows, runs `deleteAttachmentFiles`, deletes only the rows whose file is gone. A failed file keeps its row, and the sweep retries it (the sweep now also covers rows of deleted messages). `getChannelMessages` reads attachments for live messages only (a page of only deleted messages makes no attachment query). `lib/file-access.ts` refuses a file whose message is deleted (new `messageDeleted` column in the lookup). Tests: `app/actions/channel-attachment-lifecycle.test.ts`, `lib/file-access.test.ts`, and the pg test (a failed delete hides the file at once, then the sweep removes it).
3. **`deleteChannel`**: selects the channel's attachment rows (scoped by channel id and workspace id), deletes the files first, deletes the rows whose file is gone, and if any file failed returns `{ error: "Some files could not be deleted. Try again." }` and keeps the channel and the failed row. Tests: unit (all deleted, partial, none, no files, non-admin) and pg (retry succeeds).
4. **Shared file sweep** (`lib/workspace-storage.ts`, `deleteWorkspaceFiles(workspaceId)` returns `{ total, failed }`): task files (trashed included), channel files (sent and unsent, by `or` of channel workspace and key prefix), agent avatars; batches of 50; keys never logged. Used by:
   - the admin force delete route (502 on failure, rows kept; its code shrank);
   - the owner action `deleteWorkspace` (`app/actions/workspace.ts`).
   - **Finding: `DELETING` never ends in row deletion.** Nothing in the code (no job, no action) deletes the rows of a `DELETING` workspace; `deleteWorkspace` only set the status. So an owner "Delete forever" (whose dialog says "All data will be permanently deleted. There is no recovery") kept every row and file forever, and the workspace sat in Orbit as `DELETING` until an admin force-deleted it. I changed `deleteWorkspace` to do what its copy says: set `DELETING` (the workspace is closed at once), run the helper, and on success delete the workspace row and call `refreshWorkspace`; on a failed file it returns `{ error: "Some files could not be deleted. Try again." }`, keeps all rows and leaves `DELETING` (the owner can press the button again in the open dialog, or an admin finishes it in Orbit). This turns the owner delete from a soft into a hard delete. It is the one behavior change in this round that you may want to rule on; the alternative is to keep it soft and only document it.
   - Tests: `lib/workspace-storage.test.ts`, `app/actions/workspace-delete.test.ts` (files then rows, refusal keeps rows, retry after a failed attempt, name mismatch, non-owner), the route tests, and the pg test.
5. **Migration 0048:** the dead `DELETE ... 'pending'` is removed; the SQL is `SET LOCAL lock_timeout = '5s'` then `DROP NOT NULL`, and the static test pins that and that nothing is deleted. `pnpm db:generate` reports no changes twice.
6. **Sweep** (`lib/unsent-channel-attachments.ts` renamed `lib/channel-attachment-sweep.ts`, `sweepChannelAttachments`): `deleteAttachmentFiles` now deletes in batches of 50 (new `STORAGE_DELETE_BATCH`, test with 120 files and peak at most 50), and a run stops after 20 batches (`maxBatches`). The run also selects rows of deleted messages (left join, `FOR UPDATE OF` the attachment table `SKIP LOCKED`). The log line is `[trash-auto-purge] channel attachments`.
7. **Link step:** `sendChannelMessage` now inserts the message and links the uploads in one transaction with `.returning`. If the text is empty and nothing linked, the message is rolled back and the answer is `{ error: "The attachments are no longer available. Upload them again." }`. With text it still posts. Pg test: the rolled-back message does not exist afterwards.
8. **Upload route:** inserts the row (null message id) first, then uploads the file. A failed upload deletes the row (try/await; a failed row delete is logged and the sweep takes the row after 24 h). A failed insert uploads nothing. Tests cover order, failed upload, synchronous throw, failed row delete, failed insert.
9. **Cap:** a person may have 20 unsent uploads; the 21st gets 429 `{ error: "Too many files waiting to be sent. Send your message or remove some files first." }` and stores nothing (unit test at 19 and 20, and pg test). The count and insert are not atomic, so two simultaneous uploads can pass the cap by one; the cap is a guard, not a hard quota.
10. **pg test scoping and locking:** the pg test's sweeps use the `where` option with its own ids, so other rows in the database are untouched. A new case holds `FOR UPDATE` on a row in one transaction, runs the sweep (it finds 0 and does not touch the file), releases, runs it again (removes the row and the file). The pg test passes on postgres:16 after `pnpm db:migrate`, with the flag set (not skipped).

**Checks (Docker)**
- `pnpm vitest run app lib components db`: 305 files and 5218 tests pass, 8 files skipped (the other opt-in pg tests). One failure that is not from this task: `app/legacy-admin-removed.test.ts` "no source links to a legacy /admin page" reports `lib/auth-disabled-paths.ts`. That file came from the lead's commit `cfd4f02` on `feat/single-login`; its comments mention `/api/auth/admin/*`, which the legacy-link pattern matches. It needs a fix on the lead's side (reword the comment or narrow the test).
- `pnpm typecheck` and `pnpm lint:tokens` clean; `pnpm db:generate` no changes (twice); `biome format` clean on touched files.
- The Postgres container, network and volume are removed.

**For Task 8 (three pre-existing bugs found by the review, each with symptom and root cause)**
- **`channel-message-delete-leaves-files-readable`** (bug 2).
  - Symptom: deleting a channel message blanked the text but the attached files stayed in storage and stayed downloadable by anyone in the workspace who had the URL; `getChannelMessages` still returned the attachments of a deleted message (only the UI hid them).
  - Root cause: `deleteChannelMessage` only set `is_deleted` and cleared `content`; it never touched the attachment rows or files, and neither the reader nor `canReadStoredFile` looked at `is_deleted`.
  - It was reachable only after migration 0048, because uploads never worked before (see the FK bug in round 3).
  - Fix: files first through `deleteAttachmentFiles`, rows only for deleted files, readers and the file route refuse a deleted message's files, and the daily sweep retries kept rows.
- **`channel-delete-orphans-files`** (bug 3).
  - Symptom: deleting a channel left every file of its messages in storage with no row to find them.
  - Root cause: `deleteChannel` ran `db.delete(channel)`; the cascade removes messages and attachment rows, which were the only holders of the keys, and storage is never cascaded.
  - Fix: select the channel's attachment keys, delete the files first, refuse with an error and keep the channel if any file fails.
- **`workspace-delete-leaves-files-and-rows`** (bug 4).
  - Symptom: an owner's "Delete forever" ("permanently deleted, no recovery") only marked the workspace `DELETING`: all rows, files and personal data stayed, and no job ever deleted them. The only way to remove them was an Orbit admin force delete, which also left files in storage.
  - Root cause: `deleteWorkspace` set `status = 'DELETING'` and stopped; no code path turns `DELETING` into row deletion; the one hard-delete path (admin force delete) never cleaned storage.
  - Fix: one shared `deleteWorkspaceFiles` used by both paths (files first, refuse and keep rows on failure), and the owner action now deletes for real after the files.
- Docs to update (Task 8): `docs/trash.md:91-92` (workspace delete now cleans storage; both paths), `docs/agents.md:190` ("A failed delete there doesn't stop the workspace delete" is now a 502 that keeps the workspace), CLAUDE.md "Trash" and "Account Deletion"/"File Uploads" (files first for workspace, channel and channel message deletes, the 20 unsent upload cap, the daily channel sweep), the DEPLOYMENT note about the daily sweep now also removing files of deleted channel messages, and the owner workspace delete now being a hard delete.
