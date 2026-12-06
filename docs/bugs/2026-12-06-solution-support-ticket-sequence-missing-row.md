# Solution: create the counter row on first use

## What changed

`nextTicketNumber` in `lib/support/tickets.ts` now runs one upsert:

```sql
INSERT INTO support_ticket_sequence (id, value) VALUES (1, 1)
ON CONFLICT (id) DO UPDATE SET value = support_ticket_sequence.value + 1
RETURNING value AS "nextNum"
```

The first ticket inserts the row at 1. Every later ticket bumps it. No migration is needed.

## Files touched

- `lib/support/tickets.ts`
- `lib/support/tickets.test.ts`: renders the executed SQL and checks for `INSERT INTO support_ticket_sequence`, `ON CONFLICT (id) DO UPDATE` and `RETURNING`; two more tests pin the `TKT-0001` and `TKT-0123` formatting
- `lib/support/tickets.pg.test.ts`: an opt-in test against a real database (set `SUPPORT_TICKET_PG_TEST=1` and `DATABASE_URL`; a CI step runs it). Five concurrent first tickets on an empty table get `TKT-0001` to `TKT-0005`.

## Why it works

An upsert is one statement, so it stays atomic. Two tickets created at the same moment on an empty table cannot both insert: the second waits for the row lock and then bumps the counter. An existing install is unaffected, because its row already exists and the statement takes the update branch. The seed script is no longer needed. It was left in place. `createTicket` also takes this number before it counts open tickets (see the open ticket limit pair), and on a real Postgres five concurrent first tickets got `TKT-0001` to `TKT-0005`.
