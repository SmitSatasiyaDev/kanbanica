# Trash (Deleted Tasks)

Deleting a task moves it to the Trash instead of hard-deleting it. Owners and
Admins review, restore or permanently delete trashed tasks from
**Trash** in the bottom user menu (`/[workspaceId]/trash`; not part of Workspace Settings). The menu item and the page are Owner/Admin only.

## Data model
`task.deletedAt` (null = live), `task.deletedBy` (plain text user id, no FK),
`task.deletedWithParentId` (set on subtasks that were trashed *with* their
parent, so a restore brings back only those). Partial index
`task_deleted_at_idx (workspace_id, deleted_at) WHERE deleted_at IS NOT NULL`.
Migration `0029_task_trash.sql` is additive; every existing task stays live.
`isArchived` is independent of the Trash.

## Delete flow
`deleteTask` / `bulkDeleteTasks` (`app/actions/task.ts`) still require space
`full_access`. They call `softDeleteTasks()` (`lib/trash.ts`) in one
transaction: set `deletedAt/deletedBy`, clear list-pin fields, trash the live
subtasks (`parentTaskId` has no FK). They write a `task_deleted` activity row,
send the existing `task_deleted` notification and revalidate. **Nothing is
removed**: comments, history, time entries, attachment rows and files stay.

## Visibility
`notDeleted()` (`lib/task-visibility.ts`) is AND-ed into every read of `task`
(list/board/calendar/sprint/my-tasks/search/overview/export/reminders/pins/
by-id loaders/attachments/comments/time/dependencies). **Any new query that
reads `task` must use it**, except the Trash itself, the workspace task-limit
count and hard-delete cascades (list/space/workspace delete).

A trashed epic reads as "no epic" on its member cards until it is restored.
The members keep their `epic_id`, so restoring the epic brings the membership
back. A permanent delete of the epic sets the members' `epic_id` to null
(`docs/task-model.md`, Epics).

## Task limit
Trashed tasks **keep counting** toward `workspace.maxTasks` until purged
(`getWorkspaceTaskUsage` is unchanged). Restore therefore needs no capacity
check and cannot race the limit. Permanently deleting from the Trash
frees capacity.

## Restore / permanent delete (`app/actions/trash.ts`, Owner/Admin only)
- `getDeletedTasks` — top-level trashed rows (subtasks shown as a count).
- `restoreDeletedTasks` — `restoreTasks()` clears the flags and restores the
  subtasks tagged with that parent. A subtask trashed on its own can't be
  restored while its parent is still trashed.
- A restore clears a clashing external ref instead of refusing. If a live task takes a ref in the middle of the restore, the restore retries once. If a second conflict happens on the retry, nothing is restored and the action returns "Some tasks changed while restoring. Try again."; trying again works. See "External refs and restore" below.
- `permanentlyDeleteTasks` / `emptyTrash` — `purgeTasks()` deletes storage
  files first (`deleteStorageForTasks`), then rows (FK cascade). Only rows with
  `deletedAt` set can be purged. Writes an `audit_logs` entry.
- **Automatic 30-day purge:** pg-boss job `trash.auto-purge` (daily 02:30, plus one catch-up run whenever the worker boots) permanently deletes every task with `deletedAt <= now − 30 days` (`TRASH_RETENTION_DAYS`, `lib/trash-retention.ts`) — `deletedAt` is the only clock. Handler: `lib/worker/handlers/trash-auto-purge.ts`. It is stateless (re-queries each run, so downtime is caught up without relying on pg-boss backfill), batched (100 ids per query, keyset by id, 10-minute budget per run) and one failing task never stops the rest. No user notification is sent; the record is an `audit_logs` entry `trash.auto_purged`. The same daily run also retries the files of deleted comments: when a comment is deleted and a file could not be removed from storage, its attachment row is kept (and hidden), and `sweepDeletedCommentAttachments` (`lib/deleted-comment-attachments.ts`) selects up to 500 such rows on live tasks per run, deletes each file first through `deleteAttachmentFiles` (`lib/storage-cleanup.ts`), and deletes only the rows whose file is gone. The sweep logs only counts (`found`, `removed`, `kept`), and the shared delete helper logs each failed file (the attachment id and the storage error). A sweep failure is logged and never fails the job. Kept files of trashed tasks go with the task's own permanent delete.
- **One shared safe purge** (`purgeTrashedTask` / `purgeTasks` in `lib/trash.ts`) is used by the job, *Delete forever* and *Empty trash*. Per top-level task, one transaction: lock the row + its trashed subtasks `FOR UPDATE SKIP LOCKED` and re-check it is still trashed (and still past the cutoff for retention) → delete all attachment files from storage → delete the rows (FK cascade). A task restored, purged or locked by someone else meanwhile is skipped, so restore/manual/auto never race. If any file fails to delete (a missing file counts as done) the transaction rolls back: the task stays in the Trash with its metadata and is retried next run.
- Audit entries: `trash.auto_purged` (retention, no actor) and `trash.purged` (manual, with actor), each with workspace id, task id/title, deletedAt/deletedBy, reason and subtask ids. Task activity rows cascade away with the task, so `audit_logs` is the durable record.
- The Trash page shows "Purges in Nd" (whole days left) or "Pending purge" once a task is past 30 days but not yet processed.

## External refs and restore
A task's `external_ref` is unique per list among tasks that are not in the Trash
(`task_list_external_ref_unique`, a partial index on `deleted_at is null`). A
trashed task therefore gives its ref back, and a new task in the same list can
take it. See `docs/task-model.md`.

`restoreTasks()` (`lib/trash.ts`) handles the clash when the trashed task comes
back. It returns `{ restored, clearedRefs }` instead of a bare id list.

- Its first statement clears the ref of every task about to be restored (and of
  the subtasks restored with it) when a live task in the same list holds that
  ref. It runs while the rows are still in the Trash, so the restore itself
  can't hit the unique index.
- When two tasks restored in the same call share a ref, the smaller id keeps it
  and the other one loses it.
- A task that loses its ref is still restored. `restoreDeletedTasks` writes one
  `external_ref_cleared_on_restore` activity row for it, with the lost ref in
  `meta.ref`. The task feed reads "cleared the ref `<ref>` when restoring
  (another task uses it)".
- A task created between the clearing step and the restore can still take a ref
  first. Each attempt runs in its own savepoint, so a unique violation on the
  ref index undoes only that attempt, and the whole restore retries once. If a
  second conflict happens on the retry, nothing is restored and
  `restoreDeletedTasks` returns this error:
  "Some tasks changed while restoring. Try again." Trying again works.
- The conflict check binds the selected ids once, as a single JSON parameter,
  and the updates that follow run in batches of 5,000 ids inside the same
  transaction. A restore of any size therefore stays under the Postgres limit
  of 65,535 parameters per statement.

Archiving doesn't free a ref. An archived task keeps it.

## Deleting a list / project / workspace
Still a hard cascade — it also removes any trashed tasks inside (their rows
cascade away, so they cannot be restored). `deleteList` and `deleteSpace` now
delete attachment files first via `deleteStorageForTasks`.

Deleting a whole workspace has two entry points, and both call the same helper,
`deleteWorkspaceFiles` (`lib/workspace-storage.ts`). It deletes the files of
every task (trashed ones too, inline images included), the channel message
files (sent and unsent) and the agent avatars first, 50 at a time. A file that
is already missing counts as deleted.

- The owner's "Delete forever" (`deleteWorkspace`, `app/actions/workspace.ts`)
  is refused while an admin is impersonating the owner. Otherwise it sets the
  status to `DELETING` and refreshes the workspace while the member rows still
  exist, so the members' open tabs hear about it (the broadcast reads those
  rows, and the cascade removes them). It runs the helper, removes the
  workspace's unsent channel upload rows, writes the audit entry
  `workspace_deleted` ("Owner deleted workspace "name"", so an admin can tell
  who deleted it and when), and then deletes the workspace row, so it is a
  permanent delete. If a file can't be deleted it
  returns an error with no audit entry and keeps every row, and the workspace
  stays `DELETING`.
  The owner can press the button again while the dialog is open. Once the page
  reloads the workspace reads as not found for everyone (the workspace layout,
  channel access and channel file reads all need an `ACTIVE` workspace), so only an admin can
  finish it, with the force delete in Orbit → Workspaces, where the status
  column shows `DELETING`. No job finishes a `DELETING` workspace.
  The delete runs inside one server action, and the files go 50 at a time. A
  very large workspace can reach the request time limit before every file is
  gone. The workspace then stays `DELETING` and the same steps apply: files
  already deleted count as done on the next run, so a retry continues where it
  stopped.
- The admin force-delete (`app/api/admin/workspaces/[id]`) needs the exact
  workspace name in the request (400 otherwise), sets the status to
  `DELETING` first, runs the helper, and removes the unsent channel upload
  rows. It then writes `workspace_force_deleted`, deletes the row and emails
  the owner. If any file can't be deleted it answers 502 and keeps the
  workspace, which stays `DELETING` and hidden. Run the same delete again to
  finish: the route finds the workspace by id whatever its status. A wrong
  name (400) or a missing workspace (404) changes nothing.

The channel upload route answers 404 for a workspace that isn't `ACTIVE`, and
checks again after the upload. A workspace that starts deleting while a large
file is uploading gets that file and its row taken back, so nothing is stored
after the files were listed.

Deleting a channel or a channel message works the same way: the files go
first, and a failure keeps the channel (or the failed file's row).

## Not built
No undo toast on delete (restore is Owner/Admin-only, a task deleter with
space full access can't restore), no per-task "Restore" for space admins, no
restore-to-different-list, no retention setting UI (30 days is a constant).
