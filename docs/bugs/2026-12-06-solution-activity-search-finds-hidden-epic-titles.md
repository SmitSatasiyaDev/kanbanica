# Solution: leave hidden epics' titles out of the activity search text

## What changed

`searchableActivityMeta` (`lib/activity-redaction.ts`) now takes the viewer's accessible project ids. For an `epic_changed` row it removes, per side, `from_title` and `from_number` (or `to_title` and `to_number`) from the searched text unless that side's epic is visible to the viewer. "Visible" is the same test `redactEpicActivity` and the epic card filters use: the epic is live, is an epic, is not a subtask, and sits in one of the viewer's projects. `epicIsVisibleSql` (`lib/services/epic-service.ts`) gained an optional second argument, the SQL for the epic id to test, so the search reuses that one definition instead of a second copy.

`getSpaceActivity` looks the viewer's projects up once and shares the result between the search and the two redactions (`redactHiddenActivityTargets`, `redactEpicActivity`).

## Files touched

- `lib/activity-redaction.ts`
- `lib/services/epic-service.ts`
- `app/actions/space-activity.ts`
- `app/actions/space-activity-search.test.ts` (rendered-SQL test), `lib/activity-redaction.pg.test.ts` (real Postgres, opt-in)

## Why it works

The text a search can match is never more than the text the viewer is allowed to read back. For epics the two are equal: a visible epic's title still matches, so searching for an epic you can open keeps working. For link, dependency and `marked_duplicate` rows the search is stricter than the display: it leaves out the other task's title (and, on link and `marked_duplicate` rows, its number) whether or not the viewer can open that task's project, because the search SQL has no project check for them. Dependency rows name the other task by title only. A viewer can read the title of a task in a project they can open, but searching for it finds nothing. The `marked_duplicate` event follows the same rule as the link and dependency events: the same redaction on read (`redactHiddenActivityTargets`) and the same exclusion from search (`searchableActivityMeta`).
