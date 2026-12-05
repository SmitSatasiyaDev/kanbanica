import { describe, expect, it } from "vitest";
import {
  EXTERNAL_REF_INVALID_ERROR,
  EXTERNAL_REF_NEEDS_LIST_ERROR,
  EXTERNAL_REF_TAKEN_ERROR,
} from "@/lib/external-ref";
import {
  REF_INVALID_TEXT,
  REF_TAKEN_TEXT,
  refErrorText,
  resolveRefDraft,
} from "@/lib/external-ref-ui";

describe("resolveRefDraft", () => {
  it("treats an empty or blank draft as Clear when the task has a ref", () => {
    expect(resolveRefDraft("", "PLAN-1")).toEqual({ kind: "clear" });
    expect(resolveRefDraft("   ", "PLAN-1")).toEqual({ kind: "clear" });
  });

  it("does nothing for an empty draft when the task has no ref", () => {
    expect(resolveRefDraft("", null)).toEqual({ kind: "unchanged" });
  });

  it("refuses a draft over 200 characters or with a control character", () => {
    expect(resolveRefDraft("a".repeat(201), null)).toEqual({
      kind: "invalid",
    });
    expect(resolveRefDraft("a\nb", "PLAN-1")).toEqual({ kind: "invalid" });
  });

  it("saves a trimmed draft that differs from the saved ref", () => {
    expect(resolveRefDraft("  PLAN-2 ", "PLAN-1")).toEqual({
      kind: "save",
      ref: "PLAN-2",
    });
    expect(resolveRefDraft("PLAN-2", null)).toEqual({
      kind: "save",
      ref: "PLAN-2",
    });
  });

  it("changes nothing when the draft matches the saved ref", () => {
    expect(resolveRefDraft(" PLAN-1 ", "PLAN-1")).toEqual({
      kind: "unchanged",
    });
  });
});

describe("refErrorText", () => {
  it("maps the taken error to plain text shown under the field", () => {
    expect(refErrorText(EXTERNAL_REF_TAKEN_ERROR)).toEqual({
      text: REF_TAKEN_TEXT,
      inline: true,
    });
  });

  it("maps the invalid error to plain text shown under the field", () => {
    expect(refErrorText(EXTERNAL_REF_INVALID_ERROR)).toEqual({
      text: REF_INVALID_TEXT,
      inline: true,
    });
  });

  it("never shows the camelCase key", () => {
    expect(REF_INVALID_TEXT).not.toMatch(/externalRef/);
    expect(REF_TAKEN_TEXT).not.toMatch(/external ref/i);
  });

  it("passes any other error through as a toast", () => {
    expect(refErrorText(EXTERNAL_REF_NEEDS_LIST_ERROR)).toEqual({
      text: EXTERNAL_REF_NEEDS_LIST_ERROR,
      inline: false,
    });
    expect(refErrorText("You don't have permission.")).toEqual({
      text: "You don't have permission.",
      inline: false,
    });
  });
});
