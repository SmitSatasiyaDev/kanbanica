# Bug: epic activity still carries the id of an epic the viewer can't open

## Symptom

An `epic_changed` row stores `{ from, to, from_title, from_number, to_title, to_number }`. The activity readers dropped the title and number for a viewer who can't open that epic, but `from` and `to` stayed in the meta they returned. The task activity, the project activity and the workspace overview therefore handed such a viewer the id of an epic in a project they can't open.

## Where

`redactEpicActivity` in `lib/services/epic-service.ts`, used by `getTaskActivity` (`app/actions/task.ts`), `getSpaceActivity` (`app/actions/space-activity.ts`) and the recent activity of `app/actions/workspace-overview.ts`.

## Root cause

The redaction deleted the `*_title` and `*_number` keys of a hidden side and left the id key alone. Nothing in the feed text needs the id of a hidden epic, but the reader still sent it. The project activity search had the same gap: it left a hidden epic's title and number out of the searched text but still matched its id.
