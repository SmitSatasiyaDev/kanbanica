# Bug: deleting a channel message left its files in storage and readable

## Symptom

Deleting a channel message cleared its text, but the files attached to it stayed in storage. Anyone in the workspace who had the file URL could still download them, and `getChannelMessages` still returned the attachments of a deleted message. Only the UI hid them.

This could only happen once channel uploads worked at all, which is after migration `0048` (see "Channel attachment upload always fails").

## Where

- `deleteChannelMessage` and `getChannelMessages` in `app/actions/channel.ts`.
- `canReadChannelFile` in `lib/file-access.ts`, which decides who may read a stored channel file.

## Root cause

`deleteChannelMessage` only set `is_deleted` and cleared `content`. It never touched the attachment rows or their files. Neither the message reader nor the file access check looked at `is_deleted`, so a deleted message's files were still listed and still served.
