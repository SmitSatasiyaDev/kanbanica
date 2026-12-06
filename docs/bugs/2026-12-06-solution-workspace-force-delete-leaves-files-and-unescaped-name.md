# Solution: confirm on the server, delete files first, escape the email

## What changed

`DELETE /api/admin/workspaces/[id]` now works in this order:

1. Admin check (`getAdminSession()`), then the workspace lookup (404 if it does not exist).
2. The request body must carry `confirmName`, and it must pass `canForceDelete(confirmName, ws.name)`: an exact match, no trimming, never true for an empty name. Otherwise the answer is 400 `{ error: "Type the workspace name to confirm." }` and nothing is written. The dialog sends the name it collected.
3. Set the workspace to `DELETING`, so it reads as not found everywhere and the channel upload route refuses it. Nothing new is then stored while its files go.
4. Call `deleteWorkspaceFiles(id)` (`lib/workspace-storage.ts`, shared with the owner's workspace delete). It selects the storage keys: every `task_attachment` file of the workspace (a join on `task.workspace_id`, so trashed tasks and inline images are included), every `channel_message_attachment` file (through its message and channel, plus rows with no message found by the key prefix `channels/<workspaceId>/`), and the agent avatar images.
5. It deletes those files first, in batches of 50, trying every key. A file that is already missing counts as deleted. If any other delete fails, it logs the number of failures (never the keys) and the route answers 502 `{ error: "Some files could not be deleted. Try again." }`. No row is touched, so a retry still finds every key. The workspace stays `DELETING`, hidden from everyone. Run the same delete again to finish: the route finds the workspace by id whatever its status.
6. Remove the workspace's unsent channel upload rows (`deleteUnsentChannelUploads`), which have no foreign key to the workspace.
7. Only then write the audit entry `workspace_force_deleted`, delete the workspace row and queue the notice email. The audit comes after the storage step, so a retried delete is not logged twice.

The notice email's HTML escapes `& < > " '` in the workspace name and the reason. The plain-text part keeps the raw name.

## Files touched

- `app/api/admin/workspaces/[id]/route.ts`
- `app/api/admin/workspaces/[id]/route.test.ts`
- `lib/workspace-storage.ts`, `lib/workspace-storage.test.ts` (`deleteUnsentChannelUploads`; the selects are rendered to show they cover the one workspace and include trashed tasks)
- `components/orbit/workspaces/orbit-workspace-detail.tsx` (sends `confirmName`)
- `components/orbit/workspaces/force-delete.ts` (`canForceDelete`)

The route tests cover the order (`DELETING` first, then files, then audit, then rows). The status is set before any file is touched, stays `DELETING` after a 502 and the retry then succeeds, and is left alone on a 400 or a 404. A failing file of any kind gives 502 with no delete, audit or email, and every file is still tried. A missing file counts as deleted, and no more than 50 deletes run at once for 120 files. The name and reason are escaped in the HTML only. A missing, wrong-case, padded, empty or non-string `confirmName`, and a JSON `null` body, each give 400.

## Why it works

Files go first because the rows hold the only copy of the keys. A failure stops the whole delete before any row is lost, which is the rule the Trash purge already follows (`purgeTrashedTask`). Moving the name check to the server makes the dialog a convenience only.

Files that an earlier force delete already orphaned are not recoverable by this change. Channel uploads that never became a message are covered by the prefix lookup.
