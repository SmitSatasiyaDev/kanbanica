# Solution: the owner delete is a real delete, files first

## What changed

`deleteWorkspace` still checks that the caller is the owner and that the typed name matches. Then it:

1. Sets the status to `DELETING`, so the workspace reads as not found everywhere at once.
2. Calls `deleteWorkspaceFiles(workspaceId)` (`lib/workspace-storage.ts`), the same helper the admin force delete uses.
3. If any file could not be deleted, returns `{ error: "Some files could not be deleted. Try again." }`. All rows stay and the status stays `DELETING`. The owner can press the button again in the open dialog, or an admin can finish the delete in Orbit.
4. Otherwise deletes the workspace row (the database cascade removes the rest) and calls `refreshWorkspace`.

This turns the owner delete from a soft delete into the permanent one its dialog already describes. A mistaken owner delete cannot be undone by an admin, which was already true in practice: nothing ever restored a `DELETING` workspace.

## Files touched

- `app/actions/workspace.ts`
- `lib/workspace-storage.ts`, `lib/workspace-storage.test.ts`
- `app/actions/workspace-delete.test.ts`: files then rows, a refusal keeps the rows, a retry after a failed attempt works, a name mismatch is refused, a non-owner is refused

## Why it works

The helper covers the workspace's task files (trashed tasks included), channel files (sent and unsent) and agent avatars, 50 at a time, and a missing file counts as deleted. Deleting files before rows means a failure leaves the keys in place for a retry.
