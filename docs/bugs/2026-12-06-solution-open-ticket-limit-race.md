# Solution: take the sequence row lock before counting

## What changed

`createTicket` now takes the next ticket number first (the upsert on `support_ticket_sequence`), then counts the open tickets. The upsert locks the one sequence row, and every create waits for that lock, so two creates by the same person run one after the other and the second sees the first one's ticket. At the limit the transaction throws `OpenTicketLimitError`, which rolls it back, so a refused create does not use up a ticket number. The caller turns it into the same 422 answer as before.

## Files touched

- `lib/support/tickets.ts`
- `lib/support/tickets.test.ts`
- `lib/support/tickets.pg.test.ts` (opt-in: set `SUPPORT_TICKET_PG_TEST=1` and an explicit `DATABASE_URL`; a CI step runs it)

## Why it works

On a real Postgres, ten simultaneous creates by one person let exactly five through, and the five stored numbers had no gap. Five concurrent first tickets on an empty table got `TKT-0001` to `TKT-0005`. The cost is that all ticket creates are serialized, which is fine for a form people use a few times a month.
