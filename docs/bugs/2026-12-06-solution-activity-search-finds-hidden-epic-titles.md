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

The text a search can match now equals the text the viewer is allowed to read back, for epics as for linked tasks. A visible epic's title still matches, so searching for an epic you can open keeps working.
