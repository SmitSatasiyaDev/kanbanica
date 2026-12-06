import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(process.cwd(), "components/orbit/orbit-page-header.tsx"),
  "utf8"
);

describe("OrbitPageHeader title", () => {
  it("clamps a long title to two lines and keeps the full text in a tooltip", () => {
    expect(source).toContain("line-clamp-2");
    expect(source).toContain("break-words");
    expect(source).toContain("title={title}");
  });
});
