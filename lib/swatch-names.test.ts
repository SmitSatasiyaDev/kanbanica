import { describe, expect, it } from "vitest";
import { swatchLabel } from "@/lib/swatch-names";

// The two palettes in the project pickers.
const ONBOARDING = [
  "#6366F1",
  "#3B82F6",
  "#06B6D4",
  "#22C55E",
  "#EAB308",
  "#F97316",
  "#EF4444",
  "#EC4899",
  "#8B5CF6",
];
const CREATE_PROJECT = [
  "#EF4444",
  "#F97316",
  "#F59E0B",
  "#22C55E",
  "#14B8A6",
  "#3B82F6",
  "#8B5CF6",
  "#EC4899",
  "#6B7280",
  "#0EA5E9",
];

describe("swatchLabel", () => {
  it("names every swatch of both palettes, with no two sharing a name in one palette", () => {
    for (const palette of [ONBOARDING, CREATE_PROJECT]) {
      const labels = palette.map(swatchLabel);
      expect(new Set(labels).size).toBe(palette.length);
      for (const label of labels) {
        expect(label).toMatch(/^Color: [A-Z][a-z]+( [a-z]+)?$/);
      }
    }
  });

  it("matches the hex in any case", () => {
    expect(swatchLabel("#3b82f6")).toBe("Color: Blue");
    expect(swatchLabel("#3B82F6")).toBe("Color: Blue");
  });

  it("falls back to the hex value for a color it has no name for", () => {
    expect(swatchLabel("#123abc")).toBe("Color: #123ABC");
  });
});
