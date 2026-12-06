# Bug: the user's support ticket API returned admin ids and trusted the body's types

## Symptom

- `GET /api/support/tickets/[id]` returned the whole ticket row to the person who filed it, including `assignedTo` (the id of the admin it was assigned to), and every message with its `authorId`. A user could read the user ids of the admins who handled their ticket.
- `POST /api/support/tickets` and the reply route cast the request body to strings without checking. A numeric `subject` such as `12345` passed the length checks, and a body that was not a JSON object caused a server error instead of a 400.

## Where

- `app/api/support/tickets/[id]/route.ts` (GET).
- `app/api/support/tickets/route.ts` (POST) and `app/api/support/tickets/[id]/messages/route.ts` (POST).

## Root cause

The GET selected the full `support_ticket` row and `support_ticket_message.authorId` and returned them as they were, with no thought for which columns a user should see. The POST routes read `body as Record<string, string>`, a type cast that does nothing at run time, so `subject.length` was checked on whatever the client sent.
