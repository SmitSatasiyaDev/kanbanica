import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ORBIT_NAV } from "@/components/orbit/orbit-nav";

describe("Orbit nav", () => {
  const hrefs = ORBIT_NAV.flatMap((group) => group.items.map((i) => i.href));

  it("lists the nav items", () => {
    expect(hrefs.length).toBeGreaterThan(0);
  });

  it("every Orbit nav item has a page", () => {
    const missing = hrefs.filter(
      (href) => !existsSync(join(process.cwd(), "app/(orbit)", href, "page.tsx")),
    );
    expect(missing).toEqual([]);
  });
});
