# Solution: no color transition on the row and card, and the card stays inside its row

## What changed

In `components/channel/channel-message-list.tsx`:

- `transition-colors` is removed from the message row and from the file card. The hover tint now switches at once.
- The card and the file name set `text-base-content` explicitly.
- The card has `max-w-full`, so a long name truncates and the download icon stays visible. The name has `title={att.fileName}`, so the full text shows on hover.
- The card has the app focus ring: `focus-visible:ring-2 ring-base-content ring-offset-1 ring-offset-base-100`, with `outline-none`.

## Files touched

- `components/channel/channel-message-list.tsx`
- `components/channel/channel-message-list.test.ts` (source checks: no `transition-colors` on the row and card, `max-w-full`, the `title`)

## Why it works

With no transition, the text and its background change in the same frame as the theme class, so they cannot be out of step. After the change, read in the same call as a theme flip, the name is `rgb(15,17,23)` in light and `rgb(240,242,245)` in dark with no lag. At 390 px the card's right edge is at 366 px and the page does not scroll sideways.
