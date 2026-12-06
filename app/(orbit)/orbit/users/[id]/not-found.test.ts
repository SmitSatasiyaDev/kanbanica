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
