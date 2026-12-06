# Solution: an unsent upload has a null `message_id`

## What changed

- Migration `0048_channel_attachment_pending` makes `channel_message_attachment.message_id` nullable. The foreign key stays, so a non-null value must still be a real message. The migration has two statements: `SET LOCAL lock_timeout = '5s'` and `ALTER COLUMN "message_id" DROP NOT NULL`. It deletes nothing and needs no rewrite of the table.
- The upload route saves the row first, with `messageId: null`, and stores the file second. So every file that reaches storage has a row holding its key, even if the process stops between the two steps. If the file upload fails, the route deletes the row (a failed row delete is logged, and the sweep takes the row after 24 hours). If the insert fails, nothing is uploaded. Both answer 500 `{ error: "Couldn't upload this file." }`.
- A person can have 20 unsent uploads at once. The 21st gets 429 `{ error: "Too many files waiting to be sent. Send your message or remove some files first." }` and stores nothing. The count and the insert are not one atomic step, so two simultaneous uploads can pass the cap by one.
- `sendChannelMessage` (`app/actions/channel.ts`) inserts the message and links the uploads in one transaction. It links only rows that match all of: the listed ids, `uploaded_by` equal to the caller, `message_id IS NULL`, and a `file_url` that starts with `channels/<workspaceId>/`. The table has no workspace column, but the upload route puts the workspace id in the key, so the key prefix is the workspace check. The channel is not recorded at upload, so it is not checked. If the text is empty and no upload could be linked (the sweep removed it after 24 hours), the message is rolled back and the answer is `{ error: "The attachments are no longer available. Upload them again." }`. With text, the message still posts.
- `sweepChannelAttachments` (`lib/channel-attachment-sweep.ts`) deletes uploads that are still unsent after 24 hours, and the files of deleted messages whose storage delete failed. It runs at the end of the daily `trash.auto-purge` job, in its own try and catch, and logs counts only (`[trash-auto-purge] channel attachments`). It reads batches of 500 with `FOR UPDATE SKIP LOCKED`, stops after 20 batches (the next run continues), deletes files 50 at a time before their rows, and deletes only the rows whose file is gone. A send that links a row at the same moment waits for the lock and then finds the row gone.
- The workspace delete paths remove unsent channel files too, by the key prefix (see the two workspace delete pairs).

## Files touched

- `db/migrations/0048_channel_attachment_pending.sql`, `db/migrations/meta/0048_snapshot.json`, `db/migrations/meta/_journal.json`, `db/schema/channel.ts`
- `app/api/channel-attachments/route.ts`, `app/actions/channel.ts`
- `lib/channel-attachment-sweep.ts`, `lib/worker/handlers/trash-auto-purge.ts`, `lib/file-access.ts`, `lib/storage-cleanup.ts` (batches of 50)
- Tests: `db/migrations/channel-attachment-pending-migration.test.ts`, `app/api/channel-attachments/route.test.ts`, `app/actions/channel-scope.test.ts`, `app/actions/channel-attachment-lifecycle.test.ts`, `lib/channel-attachment-sweep.test.ts`, `lib/worker/handlers/trash-auto-purge.test.ts`, and the opt-in `lib/channel-attachments.pg.test.ts` (set `CHANNEL_ATTACHMENT_PG_TEST=1` and `DATABASE_URL`; a CI step runs it against the migrated database)

## Why it works

An upload that has not been sent has no message, so a null says exactly that, and the foreign key still protects every row that has one. Every stored file has a row that holds its key, so the sweep and the delete paths can delete the file before the row. Files that failed uploads left in storage before this fix have no row, so nothing can sweep them.
