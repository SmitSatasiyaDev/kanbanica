# Solution: select explicit columns and check the types

## What changed

- The user ticket GET selects explicit columns, so `assignedTo` and each message's `authorId` are no longer returned. `isAdmin` stays, so the page can still label a reply as staff.
- The user ticket POST and the reply POST check that each field is a string, and answer 400 for a body that is not a JSON object or has a wrong type.

## Files touched

- `app/api/support/tickets/[id]/route.ts`, `app/api/support/tickets/[id]/route.test.ts`
- `app/api/support/tickets/route.ts`, `app/api/support/tickets/route.test.ts`
- `app/api/support/tickets/[id]/messages/route.ts`, `app/api/support/tickets/[id]/messages/route.test.ts`

## Why it works

A response now holds only what the page shows, so a later column on the ticket table does not reach users by accident. A request with the wrong type is refused before any length check or database call. On a real server, the user GET showed no `assignedTo` or `authorId`, and a POST with `subject: 12345` returned 400.
