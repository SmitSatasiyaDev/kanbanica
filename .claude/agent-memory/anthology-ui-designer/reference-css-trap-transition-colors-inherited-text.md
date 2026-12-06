---
name: 'CSS trap: transition-colors on a wrapper lags inherited text on theme flip'
description: 'A wrapper with transition-colors animates the text color its children inherit, so text and background fall out of step after a theme flip'
metadata:
  type: reference
  modified: 2026-12-06
---

A wrapper with Tailwind transition-colors animates its own computed color. Children that set no color inherit the animating value, so after the dark class flips the text trails the page (light text on a still-light card for 150 ms, much longer in a throttled BrowserOS tab) while text elsewhere switches at once. Seen on the channel file attachment card (components/channel/channel-message-list.tsx), reported as a faint file name in the light theme. Fix: drop the transition on hover-only tints, or transition only the property you mean, and set the text color from a token on the child. Measure it by flipping the dark class and reading getComputedStyle in the same call, never after a wait. Also check max-w-full on a flex card inside a flex-wrap row, or a long truncate name pushes the card past a 390 viewport.
