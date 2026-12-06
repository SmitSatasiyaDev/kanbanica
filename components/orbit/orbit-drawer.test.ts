import { describe, expect, it } from "vitest";
import { drawerIsHidden } from "./orbit-drawer";

describe("drawerIsHidden", () => {
  it("hides a closed drawer on a small screen", () => {
    expect(drawerIsHidden({ isDesktop: false, open: false })).toBe(true);
  });

  it("shows an open drawer on a small screen", () => {
    expect(drawerIsHidden({ isDesktop: false, open: true })).toBe(false);
  });

  it("never hides the rail on desktop, where it is always on screen", () => {
    expect(drawerIsHidden({ isDesktop: true, open: false })).toBe(false);
    expect(drawerIsHidden({ isDesktop: true, open: true })).toBe(false);
  });
});
