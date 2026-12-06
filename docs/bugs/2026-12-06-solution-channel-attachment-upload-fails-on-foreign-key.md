# Solution: an unsent upload has a null `message_id`

## What changed

- Migration `0048_channel_attachment_pending` makes `channel_message_attachment.message_id` nullable. The foreign key stays, so a non-null value must still be a real message. The migration also deletes any row whose `message_id` is `'pending'` (none can exist, because the key refused them) and starts with `SET LOCAL lock_timeout = '5s'`. Dropping `NOT NULL` is a metadata change and takes no table rewrite.
- The upload route stores `messageId: null`. If the insert fails, it deletes the stored file (a failed cleanup is logged and does not change the answer) and returns 500 `{ error: "Couldn't upload this file." }`.
- `sendChannelMessage` (`app/actions/channel.ts`) links only rows that match all of: the listed ids, `uploaded_by` equal to the caller, `message_id IS NULL`, and a `file_url` that starts with `channels/<workspaceId>/`. The table has no workspace column, but the upload route puts the workspace id in the key, so the key prefix is the workspace check. The channel is not recorded at upload, so it is not checked.
- `sweepUnsentChannelAttachments` (`lib/unsent-channel-attachments.ts`) deletes uploads that are still unsent after 24 hours. It runs at the end of the daily `trash.auto-purge` job, in its own try and catch, and logs counts only. It reads batches of 500 with `FOR UPDATE SKIP LOCKED`, deletes the files first (`deleteAttachmentFiles`), and then deletes only the rows whose file is gone. A send that links a row at the same moment waits for the lock and then finds the row gone.
- Workspace force delete also removes unsent channel files, by the key prefix (see the force delete pair).

## Files touched

- `db/migrations/0048_channel_attachment_pending.sql`, `db/migrations/meta/0048_snapshot.json`, `db/migrations/meta/_journal.json`, `db/schema/channel.ts`
- `app/api/channel-attachments/route.ts`, `app/actions/channel.ts`
- `lib/unsent-channel-attachments.ts`, `lib/worker/handlers/trash-auto-purge.ts`, `lib/file-access.ts` (comment only)
- Tests: `db/migrations/channel-attachment-pending-migration.test.ts`, `app/api/channel-attachments/route.test.ts`, `app/actions/channel-scope.test.ts`, `lib/unsent-channel-attachments.test.ts`, `lib/worker/handlers/trash-auto-purge.test.ts`, and the opt-in `lib/channel-attachments.pg.test.ts` (set `CHANNEL_ATTACHMENT_PG_TEST=1` and `DATABASE_URL`; a CI step runs it against the migrated database)

## Why it works

An upload that has not been sent has no message, so a null says exactly that, and the foreign key still protects every row that has one. Every stored file now has a row that holds its key, so the sweep and the workspace force delete can delete the file before the row. Files that failed uploads left in storage before this fix have no row, so nothing can sweep them.
