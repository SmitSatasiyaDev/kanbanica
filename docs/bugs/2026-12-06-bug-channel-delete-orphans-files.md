# Bug: deleting a channel left every file of its messages in storage

## Symptom

After a channel was deleted, the files attached to its messages stayed in storage. Nothing in the app could reach them any more.

This could only happen once channel uploads worked at all, which is after migration `0048`.

## Where

`deleteChannel` in `app/actions/channel.ts`.

## Root cause

`deleteChannel` ran `db.delete(channel)`. The database cascade removes the channel's messages and their `channel_message_attachment` rows, and those rows were the only place that held the storage keys. Storage is never part of a cascade, so the files stayed with no row left to find them.
