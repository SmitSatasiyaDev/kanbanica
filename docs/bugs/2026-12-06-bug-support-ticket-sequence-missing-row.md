# Bug: the first support ticket on a new install failed with a 500

## Symptom

On a fresh database, `POST /api/support/tickets` answered 500 for the first ticket and for every ticket after it. The server log showed `TypeError: Cannot read properties of undefined (reading 'nextNum')`. Nobody could file a ticket until someone inserted a row by hand.

## Where

`nextTicketNumber` in `lib/support/tickets.ts`, called by `createTicket`.

## Root cause

Ticket numbers (`TKT-0001`, `TKT-0002`, ...) come from a one-row counter table, `support_ticket_sequence`. `nextTicketNumber` ran `UPDATE support_ticket_sequence SET value = value + 1 WHERE id = 1 RETURNING ...` and read the first returned row. Migration `0005` creates the table and inserts nothing, so on a new database the update matched no row, returned no rows, and `rows[0].nextNum` threw.

A script that inserts the row exists, `scripts/seed-support-sequence.ts`, but nothing runs it: no package script, migration, Dockerfile or compose file refers to it. An install where someone ran it by hand never saw the failure.
