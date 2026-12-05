import { describe, expect, it } from "vitest";
import {
  EXTERNAL_REF_INVALID_ERROR,
  EXTERNAL_REF_MAX_LENGTH,
  EXTERNAL_REF_NEEDS_LIST_ERROR,
  EXTERNAL_REF_TAKEN_ERROR,
  normalizeExternalRef,
} from "@/lib/external-ref";

describe("normalizeExternalRef", () => {
  it("trims", () => {
    expect(normalizeExternalRef("  plan.md#T3 \n")).toBe("plan.md#T3");
  });

  it("keeps case", () => {
    expect(normalizeExternalRef("Plan.MD#t3")).toBe("Plan.MD#t3");
  });

  it("rejects empty, 201 characters, a newline, a tab and U+007F", () => {
    expect(normalizeExternalRef("")).toBeNull();
    expect(normalizeExternalRef("   ")).toBeNull();
    expect(normalizeExternalRef("a".repeat(201))).toBeNull();
    expect(normalizeExternalRef("a\nb")).toBeNull();
    expect(normalizeExternalRef("a\tb")).toBeNull();
    expect(normalizeExternalRef("a\u007fb")).toBeNull();
    expect(normalizeExternalRef("a\u0000b")).toBeNull();
  });

  it("accepts 200 characters and unicode letters", () => {
    expect(EXTERNAL_REF_MAX_LENGTH).toBe(200);
    expect(normalizeExternalRef("a".repeat(200))).toBe("a".repeat(200));
    expect(normalizeExternalRef("Überprüfung-日本語-😀")).toBe(
      "Überprüfung-日本語-😀"
    );
  });

  it("counts characters, not UTF-16 units, toward the limit", () => {
    expect(normalizeExternalRef("😀".repeat(200))).toBe("😀".repeat(200));
    expect(normalizeExternalRef("😀".repeat(201))).toBeNull();
  });

  it("carries the exact error copy", () => {
    expect(EXTERNAL_REF_INVALID_ERROR).toBe(
      "externalRef must be 1 to 200 characters, with no line breaks or control characters."
    );
    expect(EXTERNAL_REF_TAKEN_ERROR).toBe(
      "Another task in this list already uses that external ref."
    );
    expect(EXTERNAL_REF_NEEDS_LIST_ERROR).toBe(
      "externalRef needs a task that is in a list."
    );
  });
});
