# Solution: a hidden epic's id becomes "hidden" in the readers and leaves the search text

## What changed

`redactEpicActivity` (`lib/services/epic-service.ts`) replaces the `from` or `to` string id of a side the viewer can't open with the constant `"hidden"` (`HIDDEN_EPIC_ID`), next to the title and number it already removes. A null side stays null. The placeholder is a non-empty string because the feed text only tests whether a side is set, so "added this to an epic" still reads the same.

`searchableActivityMeta` (`lib/activity-redaction.ts`) leaves the hidden side's `from` or `to` id out of the searched text too, with its title and number, using the same visibility test. A visible epic's id, title and number still match.

`docs/mcp.md` and `docs/task-model.md` now say the readers replace the id with `"hidden"` and that the search matches an epic's id, title and number only while the epic is visible.

## Files touched

- `lib/services/epic-service.ts`
- `lib/activity-redaction.ts`
- `lib/services/epic-service.test.ts`, `app/actions/epic-activity-redaction.test.ts` (three readers expect `"hidden"`)
- `app/actions/space-activity-search.test.ts` (rendered SQL), `lib/activity-redaction.pg.test.ts` (opt-in, real Postgres)
- `docs/mcp.md`, `docs/task-model.md`

## Why it works

What a viewer can read back and what they can search by are now the same: nothing in either names an epic they can't open. The feed text is unchanged because it never read the id.
