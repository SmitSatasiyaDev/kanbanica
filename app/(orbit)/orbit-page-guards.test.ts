import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ORBIT_ROOT = join(process.cwd(), "app/(orbit)/orbit");

function pagesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...pagesUnder(full));
    } else if (entry === "page.tsx") {
      found.push(full);
    }
  }
  return found;
}

describe("Orbit pages", () => {
  const pages = pagesUnder(ORBIT_ROOT);

  it("finds the Orbit pages", () => {
    expect(pages.length).toBeGreaterThan(0);
  });

  // The layout and the page render in parallel, so the layout check alone
  // does not protect a page: each page re-reads role and ban itself.
  it("every Orbit page calls requireAdmin", () => {
    const missing = pages.filter(
      (page) => !readFileSync(page, "utf8").includes("requireAdmin(")
    );

    expect(missing.map((page) => page.replace(process.cwd(), ""))).toEqual([]);
  });
});
