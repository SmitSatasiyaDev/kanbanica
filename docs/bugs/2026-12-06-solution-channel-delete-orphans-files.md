# Solution: delete the channel's files first and keep the channel if one fails

## What changed

`deleteChannel` selects the attachment rows of the channel (scoped by channel id and workspace id), deletes their files first through `deleteAttachmentFiles`, and deletes the rows whose file is gone. If any file could not be deleted, it returns `{ error: "Some files could not be deleted. Try again." }` and keeps the channel and the failed rows. Only when every file is gone does it delete the channel and call `refreshWorkspace`.

## Files touched

- `app/actions/channel.ts`
- `app/actions/channel-attachment-lifecycle.test.ts`: all files deleted, some failed, none deleted, no files, and a non-admin
- `lib/channel-attachments.pg.test.ts` (opt-in): a retry after a failed attempt succeeds

## Why it works

The rows keep their keys until the files are gone, so a failed attempt leaves everything in place for a retry. A file that is already missing counts as deleted, so the retry does not get stuck on it.
