# Bug: attaching a file in a channel always failed with a 500 and left the file in storage

## Symptom

Choosing a file in a channel composer showed an upload error. The server answered 500 for `POST /api/channel-attachments`, and the file stayed in storage with no row pointing at it. Nothing could find or delete that file later. Because no upload ever succeeded, no channel message has ever had an attachment on a database built from the migrations.

## Where

- `app/api/channel-attachments/route.ts`, which stored the file and then inserted the `channel_message_attachment` row.
- `db/schema/channel.ts`, where `channel_message_attachment.message_id` was `NOT NULL` with a foreign key to `channel_message(id)` (`ON DELETE CASCADE`, migration `0008`).

## Root cause

The upload happens before the message exists, so the route inserted a placeholder: `messageId: "pending"`, to be replaced when the message was sent. No message has the id `pending`, so the foreign key rejected the insert. The file had already been stored by then, and the route had no cleanup path, so the error escaped as a 500 and the stored file was orphaned. The send step, `sendChannelMessage`, looked for rows whose `message_id` was `'pending'`, and the database could never hold one.
