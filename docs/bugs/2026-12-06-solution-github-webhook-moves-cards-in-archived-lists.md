# Solution: the webhook leaves cards in archived lists and projects where they are

## What changed

`findCards` (`lib/services/git-effects-service.ts`) now joins `space` on the card's effective project id and selects `list.isArchived` and `space.isArchived`. `moveCard` returns false when the card, its list or its project is archived. The links of the card are still recorded, as for any matched card. No move means no status activity row and no notification. `docs/git-integration.md` (section 3.2 and the "card does not change" list) says so.

## Files touched

- `lib/services/git-effects-service.ts`
- `lib/services/git-effects-service.test.ts` (archived list, archived project, merge in an archived project)
- `lib/services/git-effects-service.pg.test.ts` (opt-in: the real join; archived project, archived list, then live again and the card moves)
- `docs/git-integration.md`

## Why it works

The webhook now applies the same rule as a web write: a card in an archived container is read-only. The check sits before the status lookup, so nothing downstream (the row-locked status change, the activity row, the notification) runs for such a card. Un-archiving the list or project makes the next event move the card again.
