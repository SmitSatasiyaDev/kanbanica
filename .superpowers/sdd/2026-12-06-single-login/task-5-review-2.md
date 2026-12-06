**Round 2: all three findings addressed. Round 3: no Critical findings, three Important.** I read files only and ran nothing.

## Round 2 verdicts

- **Important 1, server-side name confirm: ADDRESSED.**
  - `route.ts:162-171` returns 400 `{ error: "Type the workspace name to confirm." }` unless `confirmName` is a string and `canForceDelete(confirmName, ws.name)` passes.
  - The check runs before the audit, the selects and the storage deletes. The client sends `confirmName` (`orbit-workspace-detail.tsx:95`).
  - The tests cover no name, wrong case, trailing space, empty, non-string and a JSON `null` body. Each asserts audit, storage and email were not touched. A 404 comes before the name check.
- **Important 2, files that fail to delete: ADDRESSED.**
  - `route.ts:217-230` tries every key in batches of 50. If any delete fails, it answers 502 and keeps every row. A `NotFound` counts as deleted. The audit row is written after storage succeeds.
  - The log carries a count and the workspace id only. The tests cover avatar, task file and channel file failures, a synchronous throw, `NotFound`, and a peak of at most 50 deletes in flight.
- **Important 3, scoped selects: PARTIAL.**
  - The task select is proven: the rendered where has only `ws-1` and no `deleted_at`.
  - The channel select checks the params `["ws-1","channels/ws-1/%"]` and the column names, but not the `or`. A change from `or` to `and` would still pass, and the left-join conditions are not asserted.
  - It is cheap to close (see Minor 6).

## Round 3 findings

**Critical:** none.

**Important**

1. **`deleteChannelMessage` leaves the files readable.**
   - `app/actions/channel.ts:~740` (the soft-delete update) only sets `isDeleted` and clears the content. The attachment rows stay linked and the files stay in storage.
   - `getChannelMessages` (`channel.ts:~531-541`) still returns a deleted message's attachments. Only the UI hides them (`channel-message-list.tsx:188`).
   - `lib/file-access.ts` lets any non-guest workspace member read a sent channel file by key. So "delete message" leaves the file downloadable by anyone with the URL.
   - Before 0048 this could not happen, because uploads never worked. Round 3 makes it reachable.
   - Fix: in `deleteChannelMessage`, select the message's attachment rows, call `deleteAttachmentFiles`, then delete the removable rows. A failed file keeps its row. Also skip attachments for `isDeleted` messages in `getChannelMessages`.
2. **`deleteChannel` orphans files.**
   - `channel.ts:~283` runs `db.delete(channel)`. The cascade removes channel, messages and attachment rows, so no row holds the keys any more.
   - This violates the File Uploads rule: "delete the storage file before the DB record". It is newly reachable for the same reason as finding 1.
   - Fix: before the delete, select `file_url` for the channel's attachments through `channel_message`, run `deleteAttachmentFiles`, and refuse the delete if any file fails. Use the same helper and the same 502-style rule as force delete.
   - Owner-initiated workspace deletion also never touches these files. `docs/trash.md:91` records that gap as known, but channel files are now a larger share of it.
3. **Stale docs.**
   - `docs/agents.md:190` still says "A failed delete there doesn't stop the workspace delete". Round 2 made it a 502 that keeps the workspace.
   - `docs/trash.md:91` says force delete does not clean storage.
   - Both go on the Task 8 list, with the CLAUDE.md Trash and File Uploads lines the report already names.

**Minor**

1. `0048…sql:2`: the `DELETE … = 'pending'` can never match. The FK has existed since 0008, so no such row could be inserted. It is dead code, and if it ever did delete a row, it would drop the only record of that file's key. Remove it and update the static test, which pins all three statements.
2. `unsent-channel-attachments.ts:50`: `deleteAttachmentFiles` fires up to 500 deletes at once. The rest of the codebase caps at 50.
   - The loop holds a pooled connection and row locks during that storage I/O.
   - The loop has no batch or time cap. `trash.auto-purge` has a 900 s expiry, and this runs after a trash purge of up to 10 minutes.
   - Fix: delete in chunks of 50 and cap the run at about 20 batches, as the agent session sweep does.
3. `channel.ts:627-638`: the link update ignores how many rows it changed. At the 24 h edge, or if the sweep wins the lock, an attachment is silently dropped. If the text is empty, an empty message is posted. Fix: use `.returning({ id })`. If the text is empty and nothing linked, roll back the message and return an error.
4. `route.ts:99` (upload): `storage.delete(key).catch(...)` misses a synchronous throw. Use try/await. A process crash between upload and insert still orphans a file. Inserting the row first (null message id, then upload) would give the sweep a row for every file.
5. There is no per-user cap on unsent uploads. The rate limit is 60 a minute, in memory per process, at 25 MB each, and the sweep runs daily. Before this round those uploads leaked forever, so it is still a net improvement. Consider counting a user's unsent rows before accepting a new one.
6. `lib/channel-attachments.pg.test.ts` calls the real sweep, which is not scoped to the `cap-` rows. It would delete other stale unsent rows in whatever database `DATABASE_URL` points at. The gate flag protects it. Also, no test exercises `SKIP LOCKED` against a held lock. The `or` assertion gap from Important 3 above belongs here as well.

## Answers to the focus points

1. **Migration 0048:** safe on a live database.
   - `SET LOCAL lock_timeout = '5s'` applies to the whole migration transaction.
   - `DROP NOT NULL` is metadata only and idempotent. Deploying it before or after the code is safe.
   - Journal `when` (1796526869629) is greater than 0047's. The 0048 snapshot differs from 0047 only in `id`, `prevId` and `notNull:false` on `message_id`.
2. **Upload route:** the auth, rate limit, membership, size and MIME checks are untouched, and the insert block is the only change. The file is deleted if the insert fails, apart from the gaps in Minor 4.
3. **Linking:** a user cannot link someone else's upload or another workspace's. The update requires `uploaded_by = caller`, `message_id IS NULL` and key prefix `channels/<workspaceId>/%`. The workspace id is a verified UUID, so the `LIKE` has no wildcard problem.
   - Channel A to channel B is harmless. The sender must already be allowed to post in B (guests need membership), the file is their own, and the composer is not channel-scoped, so drafts carry across channels. No fix is needed. A channel column would need a second migration for no gain.
4. **Sweep:**
   - Storage goes first, and only rows whose file is gone are deleted.
   - Batches use keyset paging on `id`, so a kept row is not re-read in the same run. The loop ends on a short batch, which `SKIP LOCKED` does not break.
   - The 24 h race is sound under READ COMMITTED. A send that waits on the lock finds the row gone and updates nothing; a send that commits first is skipped or re-checked out of the batch. The only cost is the silent drop in Minor 3.
   - The handler logs counts only. The shared helper logs the attachment id and the error object, and does not log the key.
5. **`messageId` readers:** the only users are `channel.ts` (the null guard is fine), the upload route, the force-delete route (left joins) and `file-access.ts` (unsent branch, with a test at `file-access.test.ts:289`). No raw SQL or other consumers exist.
6. **Force delete:** covered by the verdicts above. The `like` prefix uses a verified workspace id.
7. **CI step:** identical to the other pg steps. It sets the flag and `DATABASE_URL`, writes a JSON report, and fails on fewer than 1 passed, any failed or any skipped.
8. **Tests fail without the change:**
   - The migration static test, the null `messageId` route test, the link-step where-clause test, the sweep and handler tests, and the pg test all depend on 0048 or the new code.
   - The `or` clause in the channel select is the only weak spot.

I saved one note at `~/Desktop/Projects/kanbanica/.claude/agent-memory/anthology-reviewer/project-channel-attachment-lifecycle.md`. It is git-ignored and I left it uncommitted.

Skills used: none matched.

**Verdict:** Round 2 is confirmed except the partial Important 3 gap. Round 3's migration, upload, linking and sweep are correct and safe to merge, but not until Important 1 and 2 are fixed. Under the no-defer rule these need a fix now. Both are small and use the existing `deleteAttachmentFiles` helper.

Files:
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a3b726ce2585c2235/app/actions/channel.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a3b726ce2585c2235/lib/unsent-channel-attachments.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a3b726ce2585c2235/app/api/channel-attachments/route.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a3b726ce2585c2235/db/migrations/0048_channel_attachment_pending.sql`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a3b726ce2585c2235/app/api/admin/workspaces/[id]/route.ts`