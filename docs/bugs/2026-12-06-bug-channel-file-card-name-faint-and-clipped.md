# Bug: the file name on a channel file card read faint after a theme flip, and long names ran off the screen

## Symptom

- In a chat channel, the file name on a sent file card looked faint right after the theme was switched to light.
- On a 390 px wide screen, a card with a long file name ran past the right edge and its download icon was clipped, instead of the name being cut with an ellipsis.

## Where

The message row and the file card in `components/channel/channel-message-list.tsx`.

## Root cause

- **Faint name.** The row and the card had `transition-colors` (150 ms). The file name sets no color of its own, so it inherits the card's animating `color`. When the `dark` class flips, the rest of the page switches at once while the card text and background trail behind it, so for a moment light text sits on a card that is still turning white. In a throttled or background tab the transition can hold much longer, which is how it showed up as a faint name in a screenshot. The settled colors were fine: 18.87:1 in light and 15.57:1 in dark for the name. The cause was the transition, not a color token.
- **Clipping.** The card is a flex item in a `flex-wrap` row with no `max-w-full`, so `truncate` on the name never took effect. The card's right edge was at 423 px on a 390 px screen.
