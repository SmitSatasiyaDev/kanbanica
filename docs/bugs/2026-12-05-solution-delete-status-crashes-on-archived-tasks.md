# Solution: count active and hidden tasks separately when deleting a status

## What changed

`deleteStatus` in `lib/services/status-service.ts` runs in one transaction and checks, in order:

1. Active tasks (`is_archived = false` and not in the Trash). If any: `Reassign or delete the N task(s) using this status first`, with code `STATUS_IN_USE` and `taskCount`.
2. Archived or trashed tasks. If any: `Archived or trashed tasks still use this status. Restore and move them, or delete them permanently, first.`
3. Last CLOSED status of the list: `A list must have at least one closed status`.

Only then does it delete. The transaction returns the outcome instead of throwing sentinel strings. `deleteListStatus` (`app/actions/list.ts`) is now a wrapper over it.

## Files touched

- `lib/services/status-service.ts` (new)
- `lib/services/status-service.test.ts` (tests for each refusal and the successful delete)
- `app/actions/list.ts` (wrapper)

## Why it works

Every task that still references the status is counted before the delete, so the foreign key is never hit. Trashed tasks are no longer reported as reassignable.
