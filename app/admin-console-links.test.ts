import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function read(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8");
}

describe("Admin Console entry points", () => {
  it.each([
    "components/workspace/workspace-shell.tsx",
    "components/scaffold/app-shell.tsx",
  ])("%s links Admin Console to /orbit", (path) => {
    const source = read(path);

    expect(source).toContain("Admin Console");
    expect(source).toContain('href="/orbit"');
    expect(source).not.toContain("Admin Panel");
  });

  it("Orbit header says Admin Console", () => {
    expect(read("components/orbit/orbit-sidebar.tsx")).toContain(
      "Admin Console"
    );
  });
});
