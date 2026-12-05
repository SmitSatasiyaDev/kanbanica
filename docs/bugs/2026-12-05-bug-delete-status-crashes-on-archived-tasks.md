# Bug: deleting a status used only by archived tasks crashes the server action

## Symptom

Deleting a status that is used only by archived tasks throws an unhandled server error instead of showing a message. Separately, trashed tasks were counted in the "Reassign or delete the N task(s) using this status first" message, although they cannot be reassigned.

## Where it happened

`deleteListStatus` in `app/actions/list.ts`.

## Root cause

The task count filtered on `is_archived = false` only. Archived tasks were ignored, so the delete ran, and `task.status_id` references `list_status` with `ON DELETE NO ACTION`, so the database rejected it and the error was rethrown. Trashed tasks (not archived) were counted as active ones.
