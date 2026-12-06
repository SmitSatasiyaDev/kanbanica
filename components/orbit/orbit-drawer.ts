/**
 * Whether the Orbit rail is out of reach: closed, and on a screen where it is
 * a slide-in drawer. A hidden rail must leave the tab order and the
 * accessibility tree (`inert` + `aria-hidden`), or a keyboard user tabs
 * through links they cannot see. On desktop the rail is always on screen.
 */
export function drawerIsHidden({
  isDesktop,
  open,
}: {
  isDesktop: boolean;
  open: boolean;
}): boolean {
  return !(isDesktop || open);
}
