import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(process.cwd(), "components/orbit/orbit-sidebar.tsx"),
  "utf8"
);

describe("OrbitSidebar source", () => {
  it("keeps rail text at slate-400 or lighter (slate-500 on slate-950 is 4.23:1)", () => {
    expect(source).not.toContain("text-slate-500");
    expect(source).not.toContain("text-slate-600");
  });

  it("takes a closed small-screen drawer out of the tab order and the a11y tree", () => {
    expect(source).toContain("inert={hidden}");
    expect(source).toContain("aria-hidden={hidden || undefined}");
  });

  it("tells assistive tech whether the drawer is open", () => {
    expect(source).toContain("aria-expanded={mobileOpen}");
    expect(source).toContain("aria-controls=");
  });

  it("closes on Escape and returns focus to the hamburger", () => {
    expect(source).toContain('"Escape"');
    expect(source).toContain("menuButtonRef.current?.focus()");
  });

  it("does not slide when the user asks for reduced motion", () => {
    expect(source).toContain("motion-reduce:transition-none");
  });
});
