# Bug: duplicating a list resets every status's dashboard category to Open

## Symptom

After a list is duplicated, every status in the copy has the dashboard category `OPEN`, whatever the source used. A "Done" status that counted as `COMPLETED` in the source counts as `OPEN` in the copy, so the Workspace Overview analytics for the copied list are wrong (completed tasks show as open work).

## Where it happened

`duplicateList` in `app/actions/list.ts`, in the step that copies the list's statuses.

## Root cause

The status copy listed the columns it carried over (`name`, `color`, `type`, `orderIndex`) and left out `dashboardCategory`. The column is `NOT NULL DEFAULT 'OPEN'` (`db/schema/list.ts`), so the insert succeeded and every copied status silently took the default.
