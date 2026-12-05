# Solution: refuse to change the type of the last closed status

## What changed

`updateStatus` in `lib/services/status-service.ts` now counts the other CLOSED statuses of the list when the status being updated is CLOSED and the patch sets a type other than CLOSED. If there are none, it returns `"A list must have at least one closed status"` and writes nothing.

The check and the update run in one transaction that first locks the list row (`SELECT ... FROM list WHERE id = ? FOR UPDATE`). The status's own type is re-read after the lock is held, so the check never uses a type another request has since changed. `createStatus` and `deleteStatus` take the same lock, so two parallel changes on one list take turns: each one counts the other CLOSED statuses after the previous one has committed.

`updateListStatus` (`app/actions/list.ts`) is now a thin wrapper over `updateStatus`, so the web and the MCP tools share the same guard.

## Files touched

- `lib/services/status-service.ts` (new, holds the guard)
- `lib/services/status-service.test.ts` (tests: refused for the last CLOSED status, allowed when another CLOSED status exists)
- `app/actions/list.ts` (wrapper)

## Why it works

The check runs before the update, in the one function every caller goes through, and it runs under the list-row lock. Without the lock, two requests could each see "another CLOSED status exists" (for example two CLOSED statuses both changed to OPEN at once) and together leave the list with none. With it, the second request sees the first one's result and is refused. The same message, rule and lock protect delete.
