/**
 * Keyboard focus ring for a plain text link in Orbit (a table row link, a
 * member link). Project rule for custom focusable elements outside
 * `components/ui/`: `ring-base-content` with the base-100 offset, shown for
 * keyboard focus only so a mouse click leaves no ring.
 */
export const ORBIT_LINK_FOCUS =
  "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100";
