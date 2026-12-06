# Solution: the owner delete is a real delete, files first

## What changed

`deleteWorkspace` first refuses while an admin is impersonating the owner ("You can't delete a workspace while impersonating its owner."), the same rule account deletion has. It still checks that the caller is the owner and that the typed name matches. Then it:

1. Sets the status to `DELETING`, so the workspace reads as not found everywhere at once.
2. Awaits `refreshWorkspace` while the member rows still exist. The broadcast reads those rows to find the people to tell, and the cascade removes them, so a refresh after the delete would reach no one and the members' open tabs would never hear of it.
3. Calls `deleteWorkspaceFiles(workspaceId)` (`lib/workspace-storage.ts`), the same helper the admin force delete uses.
4. If any file could not be deleted, returns `{ error: "Some files could not be deleted. Try again." }`. All rows stay, the status stays `DELETING` and no audit entry is written. The owner can press the button again in the open dialog, or an admin can finish the delete in Orbit.
5. Otherwise removes the workspace's unsent channel upload rows (`deleteUnsentChannelUploads`: rows with no message, matched by the `channels/<workspaceId>/` key prefix, because they have no foreign key to the workspace).
6. Writes the audit entry `workspace_deleted` ("Owner deleted workspace "name""). The row delete leaves nothing to look the workspace up by, so the entry comes first. It lets an admin tell who deleted a workspace and when.
7. Deletes the workspace row (the database cascade removes the rest) and refreshes again for the caches.

This turns the owner delete from a soft delete into the permanent one its dialog already describes. A mistaken owner delete cannot be undone by an admin, which was already true in practice: nothing ever restored a `DELETING` workspace.

## Files touched

- `app/actions/workspace.ts`
- `lib/workspace-storage.ts`, `lib/workspace-storage.test.ts` (including `deleteUnsentChannelUploads`)
- `components/workspace/security-settings.tsx` (a stale comment)
- `app/actions/workspace-delete.test.ts`: the writes at each step (shut first, files next, rows last), a refresh before the cascade that finishes before the file delete starts, the audit entry before the row delete and none on a failure, a refusal while impersonating, a refusal keeps the rows, a retry after a failed attempt works, a name mismatch is refused, a non-owner is refused

## Why it works

The helper covers the workspace's task files (trashed tasks included), channel files (sent and unsent) and agent avatars, 50 at a time, and a missing file counts as deleted. Deleting files before rows means a failure leaves the keys in place for a retry.
