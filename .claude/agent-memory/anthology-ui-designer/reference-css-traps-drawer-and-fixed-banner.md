---
name: 'CSS traps: drawer focus and fixed centered banner'
description: 'Two Tailwind layout traps hit in the Orbit shell: visibility transition blocks focus on open, and left-1/2 shrinks fit-content width'
metadata:
  type: reference
  modified: 2026-12-06
---

A slide-in drawer that hides itself with max-lg:invisible and transitions visibility cannot take focus in the same commit it opens: visibility is still hidden at the first frame. Give the open state a transition-property of transform only (visibility flips at once) and the closed state transform plus visibility (hides after the slide). A fixed element centered with left-1/2 and -translate-x-1/2 measures max-w-fit against the space right of the 50 percent line, so it shrinks to about half the viewport at 390. Use fixed inset-x-4 mx-auto w-fit max-w-full instead. Why: both cost a re-render pass during the 0.15.0 Orbit shell fix check (components/orbit/orbit-sidebar.tsx, impersonation-banner.tsx).
