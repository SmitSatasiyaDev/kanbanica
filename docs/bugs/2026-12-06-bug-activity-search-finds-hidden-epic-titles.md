# Bug: project activity search finds the title of an epic the viewer can't open

## Symptom

An `epic_changed` row ("added this to an epic") stores the epic's number and title in its `meta`. The activity readers drop them for a viewer who can't open that epic, so the feed reads "added this to an epic". The project activity search still matched them: typing part of a hidden epic's title returned the row, so a hit told the viewer that some epic they can't open has that text in its title.

## Where

`getSpaceActivity` in `app/actions/space-activity.ts`, through `searchableActivityMeta` in `lib/activity-redaction.ts`. That helper already left the other task's names out of link and dependency rows (see `2026-12-05-bug-activity-shows-hidden-task-titles.md`) but searched `epic_changed` meta whole.

## Root cause

The search matched `meta::text`, which still holds `from_title`, `from_number`, `to_title` and `to_number`, while the readers redact those keys on the way out. The redaction and the search used different rules, so the search leaked what the redaction hid.
