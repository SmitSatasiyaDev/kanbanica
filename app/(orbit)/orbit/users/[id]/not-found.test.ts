import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("/orbit/users/[id] not found", () => {
  const source = read("not-found.tsx");

  it("keeps an h1 through OrbitPageHeader and links back to the users list", () => {
    expect(source).toContain("OrbitPageHeader");
    expect(source).toContain('backHref="/orbit/users"');
    expect(source).toContain('backLabel="Back to users"');
  });

  it("is a client module, because OrbitLoadError receives an error object", () => {
    expect(source.startsWith('"use client"')).toBe(true);
  });
});

describe("/orbit/users pages follow the rest of Orbit", () => {
  const detail = read("page.tsx");
  const list = read("../page.tsx");
  const notFound = read("not-found.tsx");

  it("use the People eyebrow, the name of their rail group", () => {
    for (const source of [detail, list, notFound]) {
      expect(source).toContain('eyebrow="People"');
      expect(source).not.toContain('eyebrow="Admin"');
      expect(source).not.toContain('eyebrow="User"');
    }
  });

  it("share ORBIT_LINK_FOCUS instead of a private copy of the ring", () => {
    for (const source of [detail, list]) {
      expect(source).toContain("ORBIT_LINK_FOCUS");
      expect(source).not.toMatch(/const LINK_FOCUS\b/u);
    }
  });

  it("the detail page uses the one Orbit back link", () => {
    expect(detail).toContain("<OrbitBackLink");
    expect(detail).not.toContain("ArrowLeftIcon");
  });

  it("the ban reason alert clips its side stripe to the rounded corners", () => {
    expect(detail).toMatch(/<Alert className="[^"]*overflow-hidden[^"]*"/u);
  });
});

describe("/orbit/users tables", () => {
  const detail = read("page.tsx");
  const list = read("../page.tsx");

  it("wrap the sessions and workspaces tables in OrbitTableScroll", () => {
    expect(detail.match(/<OrbitTableScroll/gu)).toHaveLength(2);
    expect(detail).toContain('label="Workspaces"');
    expect(detail).toContain('label="Sessions"');
  });

  it("wraps the users list table in OrbitTableScroll", () => {
    expect(list.match(/<OrbitTableScroll/gu)).toHaveLength(1);
    expect(list).toContain('label="Users"');
  });
});
