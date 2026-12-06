# Bug: two simultaneous ticket creates could get past the open-ticket limit

## Symptom

A person may have at most 5 open support tickets. If they sent two create requests at the same moment while they had 4 open, both could succeed and leave them with 6.

## Where

`createTicket` in `lib/support/tickets.ts`.

## Root cause

`createTicket` counted the person's open tickets inside a transaction and inserted afterwards, with no lock between the two. At the default isolation level both transactions saw 4 open tickets, and both inserted.
