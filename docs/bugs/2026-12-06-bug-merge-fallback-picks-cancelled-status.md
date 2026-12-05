# Bug: a merge in a list with no `done` status picks the Cancelled status as its fallback

## Symptom

When a pull request was merged and the card's list had no status with the role `done`, the merge target was the first CLOSED status in board order, whatever its role. In a list ordered Cancelled, then Shipped (a CLOSED status with no role), that was Cancelled. In the first version of the webhook the card was filed as Cancelled. A later fix (`3febf7d`) refused a Cancelled target, but only after the pick, so the merge then moved nothing even though Shipped was a valid place for a finished card.

## Where

`doneStatus` in `lib/status-landing.ts`, used by the merge target in `moveFor` (`lib/services/git-effects-service.ts`).

## Root cause

`doneStatus` has one fallback, the first CLOSED status, and no way to leave a role out. The webhook checked the role of the single row it got back instead of asking for the right row, so the pick and the rule disagreed: a card was either filed as Cancelled or left open, never filed under the next CLOSED status.
