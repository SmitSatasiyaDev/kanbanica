# Solution: mark the message deleted first, then delete its files, then their rows

## What changed

- `deleteChannelMessage` marks the message deleted first, so readers refuse it at once. It then selects the message's attachment rows and deletes their files through `deleteAttachmentFiles`, and deletes only the rows whose file is gone. A file that cannot be deleted keeps its row, so its key is not lost.
- `getChannelMessages` reads attachments for live messages only. A page of only deleted messages makes no attachment query.
- `canReadChannelFile` (`lib/file-access.ts`) returns false for a file whose message is deleted. This covers the window where a storage delete failed and the file is still there.
- The daily channel sweep (`sweepChannelAttachments`, `lib/channel-attachment-sweep.ts`) also selects rows of deleted messages and retries their files, so a failed delete is cleaned up on a later run.

## Files touched

- `app/actions/channel.ts`
- `lib/file-access.ts`, `lib/file-access.test.ts`
- `lib/channel-attachment-sweep.ts`, `lib/channel-attachment-sweep.test.ts`
- `app/actions/channel-attachment-lifecycle.test.ts`
- `lib/channel-attachments.pg.test.ts` (opt-in): a failed delete hides the file at once, then the sweep removes it

## Why it works

The message is marked deleted before any file is touched, so there is no moment when it is visible and its files are half gone. If storage fails, the file is unreadable anyway and the row that holds its key stays until the sweep succeeds.
