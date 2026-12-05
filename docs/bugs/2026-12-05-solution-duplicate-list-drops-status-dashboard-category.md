# Solution: copy the dashboard category when duplicating a list

## What changed

The status copy in `duplicateList` now includes `dashboardCategory: s.dashboardCategory` next to `name`, `color`, `type` and `orderIndex`. Nothing else about the copy changed: order indexes are kept and every status still gets a new id that tasks are mapped to.

## Files touched

- `app/actions/list.ts` (one added field)
- `app/actions/list-duplicate-limit.test.ts` (new test: the inserted status rows keep `name`, `type`, `dashboardCategory` and `orderIndex` for an OPEN, an ACTIVE/REVIEW and a CLOSED/COMPLETED status)

## Why it works

The insert now carries the source value instead of falling back to the column default. The new test failed before the change (`dashboardCategory` was `undefined` in every inserted row) and passes after it.
