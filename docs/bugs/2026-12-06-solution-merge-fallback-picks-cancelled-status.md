# Solution: the merge target leaves out Cancelled statuses

## What changed

`doneStatus` (`lib/status-landing.ts`) takes an option, `{ excludeCancelled }`. With it the fallback is the first CLOSED status whose role is not `cancelled`; a CLOSED status with no role counts. The `done` status still wins when there is one, and a list with no other CLOSED status answers null. The webhook's merge target asks for it, so a merge with no `done` status files the card under the first non-Cancelled CLOSED status, and a list whose only CLOSED status is Cancelled gets no move. The default for every other caller (such as the web "complete" action) is unchanged. `docs/git-integration.md` (the move table and its rules) says so.

## Files touched

- `lib/status-landing.ts`
- `lib/services/git-effects-service.ts`
- `lib/status-landing.test.ts` (renders the where clause, with and without the option)
- `lib/services/git-effects-service.test.ts` (the call carries the option; a null answer means no move)
- `lib/services/git-effects-service.pg.test.ts` (opt-in: a merge files a card under a role-less "Shipped" when the `done` status is relabeled `cancelled`)
- `docs/git-integration.md`

## Why it works

The role rule is part of the query, so the database returns the right row in board order and the code no longer has to guess what to do with a wrong one. A merge can never file a card as Cancelled, and it no longer gives up when a usable CLOSED status exists after a Cancelled one.
