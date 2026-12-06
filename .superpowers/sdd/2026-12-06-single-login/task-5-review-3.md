Round 4 fixes every round-3 code finding. I found no Critical issues and four Important ones. I read files only and ran nothing, so the unit and pg test results are the writer's, not mine.

## Verdicts on `task-5-review-2.md`

- **Important 1, `deleteChannelMessage` leaves files readable: ADDRESSED.**
  - `channel.ts:812-835` marks the message deleted first, then deletes the files, then deletes only the rows whose file is gone.
  - `getChannelMessages` reads attachments for live messages only.
  - `canReadChannelFile` (`file-access.ts:~106`) refuses a file whose message is deleted.
  - Permission checks are unchanged. A failed file keeps its row, and the daily sweep retries it.
- **Important 2, `deleteChannel` orphans files, and owner workspace delete: ADDRESSED.**
  - `channel.ts:289-318` selects the files scoped by channel id and workspace id. It deletes files, then rows, and returns an error with the channel kept on any failure.
  - The owner workspace delete now goes through the shared helper (details below).
- **Important 3, stale docs: NOT ADDRESSED in this round.** No doc changed. The report assigns them to Task 8 and the list is complete. It now also needs the point that the owner delete is a hard delete.
- **Minor 1, dead `DELETE` in 0048: ADDRESSED.** The SQL is `SET LOCAL lock_timeout` then `DROP NOT NULL`. The 0048 snapshot differs from 0047 only in `id`, `prevId` and `notNull:false`. The journal is unchanged this round. The static test pins both statements and forbids `DELETE`.
- **Minor 2, sweep batches: ADDRESSED.** Storage deletes run in chunks of 50 (`STORAGE_DELETE_BATCH`), and a run stops after 20 batches. The rows of deleted messages are included, and the `SKIP LOCKED` locking stays on the attachment table only.
- **Minor 3, link step ignores row count: ADDRESSED.** The message insert and the link run in one transaction with `.returning`. An empty message with nothing linked rolls back.
- **Minor 4, upload row first: ADDRESSED.** The row is inserted first, then the file is uploaded. A failed insert uploads nothing. A failed upload removes the row, using try/await. One edge remains (Minor 2 below).
- **Minor 5, per-user cap: ADDRESSED.** The cap is 20 unsent uploads per person, with 429 on the 21st. The race can exceed it by the number of simultaneous requests, not by exactly one. The 60 uploads a minute rate limit bounds that.
- **Minor 6, pg test scoping and `or` assertion: ADDRESSED.** The pg sweeps use `where` with their own ids. A `SKIP LOCKED` test with a held lock exists. The `or` clause and both left joins are rendered and asserted in `lib/workspace-storage.test.ts`.

## Focus points

1. **Owner workspace delete** (`app/actions/workspace.ts:1404-1465`).
   - Only an ACTIVE `OWNER` can run it. The old flow had no re-auth, so none is missing. The typed-name check is unchanged.
   - It sets `DELETING`, deletes the files, returns an error and stays `DELETING` if any file fails, and otherwise deletes the row. A retry works because `getWorkspaceMembership` does not look at workspace status, and a missing file counts as deleted.
   - `DELETING` is still hidden and refused: the layout, `resolveChannelContext` and `canReadChannelFile` all require ACTIVE. The upload route does not (Important 2).
   - Every table with a workspace id cascades, including `api_token` and `agent`, so agent and MCP tokens die with the row. No worker job keys on a workspace id.
   - The old flow notified no one, so no notification is missing. The broadcast call does not reach anyone (Important 1).
2. **`deleteWorkspaceFiles`** (`lib/workspace-storage.ts`).
   - It covers task attachments and inline images, trashed tasks included, plus channel files and agent avatars. A grep of `storage.upload` shows no other workspace-scoped file kinds. The user avatar is not workspace data.
   - The channel select is an `or` of the channel's workspace id and the key prefix, so unsent uploads are found. The workspace id is a real, looked-up id, so the `LIKE` is safe. A pg test shows another workspace's key is untouched.
3. **Channel and message deletes:** correct as in verdicts 1 and 2. The `deleteChannel` selects use `innerJoin` to messages and include already-deleted messages.
4. **Upload:** a row without a file is never served, because the id is returned only after the upload succeeds, and `canReadStoredFile` needs the uploader. The failure cleanup is correct except for the ambiguous case below. The link guard (own upload, null message, workspace key prefix) is intact.
5. **Sweep:** correct. The keyset paging, `SKIP LOCKED`, storage-first order and the rows of deleted messages all hold. Counts only are logged.
6. **0048:** only the dead delete is gone.
7. **Tests:** they fail without the change, with one exception. The selects in `deleteChannelMessage` and `deleteChannel` are not asserted (Important 4).

## New findings

**Critical:** none.

**Important**

1. **The workspace broadcast reaches no one.**
   - `workspace.ts:1443-1444` deletes the workspace row, then calls `refreshWorkspace`.
   - `broadcastDataChanged` (`lib/realtime/broadcast.ts:~20`) reads `workspace_member` rows. The cascade has already removed them, so `userIds` is empty and no `pushToUser` fires.
   - Other members' open tabs get no signal. The test mocks `refreshWorkspace`, so it cannot show this.
   - Fix: call `refreshWorkspace(workspaceId)` right after the `DELETING` update, while the members still exist. Keep or repeat the call after the delete for the cache.
2. **The channel upload route ignores workspace status.**
   - `app/api/channel-attachments/route.ts:~55` checks membership only.
   - A `DELETING` workspace, including one stuck after a failed delete, still accepts uploads. A file stored after `deleteWorkspaceFiles` has listed its keys is orphaned by the cascade.
   - Fix: refuse unless the workspace status is ACTIVE, using the same check as `canReadChannelFile`.
3. **The owner's irreversible delete leaves no audit trace.**
   - The force delete writes `workspace_force_deleted` before the row delete. `deleteWorkspace` writes nothing.
   - Before this round the workspace stayed in Orbit as `DELETING`, so there was a trace. Now it vanishes, and support cannot tell who deleted it or when.
   - Fix: call `audit({ action: "workspace_deleted", ... })` before the row delete.
4. **No test proves that the delete selects are scoped.**
   - The mocked tests in `channel-attachment-lifecycle.test.ts` return queued rows, so a dropped `where` still passes. The pg tests have no negative case.
   - If the filter on the message id (`channel.ts:~829`) or on channel id plus workspace id (`channel.ts:~296-300`) were dropped, the action would delete every attachment file in storage, and that code path writes only these rows.
   - Fix: render the `where` of both selects as `lib/workspace-storage.test.ts` does. Add pg assertions that another message's and another channel's files stay in place.

**Minor**

1. **Unsent upload rows outlive the workspace.** `channel_message_attachment` rows with a null `message_id` have no FK to the workspace. After a successful hard delete their files are gone but the rows (file name, uploader id) stay until the next sweep, and that sweep also needs the daily job to run. Fix: after the file step succeeds, also delete the rows with `file_url LIKE 'channels/<ws>/%'`, in both the owner path and the force-delete route.
2. **Ambiguous upload failure.** If `storage.upload` throws after the object was written (a lost response), the code deletes the row (`route.ts:~117`) and the file is orphaned. Fix: on failure call `deleteAttachmentFiles` for that row and delete the row only when it succeeds. Otherwise keep it for the sweep. A missing file counts as deleted.
3. **Stuck `DELETING` has no retry path in the UI.** After a failed or timed-out file delete, the layout 404s the workspace, so only an Orbit admin can finish it. Files are deleted in batches of 50 inside one server action, so a very large workspace may hit the request limit. This is acceptable for now, but record it in the docs.
4. **No impersonation guard.** An Orbit admin impersonating the owner can now hard-delete a workspace. Account deletion refuses while impersonating. Consider the same here.
5. **Stale comment** at `components/workspace/security-settings.tsx:53`: "The workspace is now DELETING". It is now deleted.
6. **Test-order wording.** The `deleteWorkspace` test title claims files come first, but its first test cannot prove the order. The failure test does prove it.

**Verdict:** Round 4 closes every round-3 finding in code. Merge only after Important 1-4. Each has a small, concrete fix, and none changes the design.

Skills used: none matched.

Notes: I updated `~/Desktop/Projects/kanbanica/.claude/agent-memory/anthology-reviewer/project-channel-attachment-lifecycle.md`. It is git-ignored and I left it uncommitted. I started no background commands, so none remain.

Files:
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a5ec5830b080d2074/app/actions/workspace.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a5ec5830b080d2074/app/actions/channel.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a5ec5830b080d2074/app/api/channel-attachments/route.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a5ec5830b080d2074/lib/workspace-storage.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a5ec5830b080d2074/lib/realtime/broadcast.ts`
- `~/Desktop/Projects/kanbanica/.claude/worktrees/agent-a5ec5830b080d2074/app/actions/channel-attachment-lifecycle.test.ts`