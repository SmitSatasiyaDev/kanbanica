import { describe, expect, it } from "vitest";
import {
  coerceMcpValue,
  FIELD_VALUE_MESSAGE_PATTERN,
  TEXT_MAX,
} from "@/lib/custom-fields/mcp-values";
import { validateCustomFieldValue } from "@/lib/custom-fields/validation";

const options = [
  { id: "o1", label: "High" },
  { id: "o2", label: "Low" },
  { id: "o3", label: "Medium" },
];

const select = {
  type: "SINGLE_SELECT" as const,
  config: { options },
};
const multi = { type: "MULTI_SELECT" as const, config: { options } };

describe("coerceMcpValue", () => {
  it("labels resolve case-insensitively to option ids", () => {
    expect(coerceMcpValue(select, "  hIgH ", "me-id")).toEqual({ value: "o1" });
    expect(coerceMcpValue(select, "o2", "me-id")).toEqual({ value: "o2" });
    expect(coerceMcpValue(select, "nope", "me-id")).toEqual({
      error: "Option not found. Use list_custom_fields to see the options.",
    });
  });

  it("an id wins over a label that spells the same", () => {
    const tricky = {
      type: "SINGLE_SELECT" as const,
      config: {
        options: [
          { id: "a", label: "b" },
          { id: "b", label: "other" },
        ],
      },
    };
    expect(coerceMcpValue(tricky, "b", "me-id")).toEqual({ value: "b" });
  });

  it("an ambiguous label is refused", () => {
    const dup = {
      type: "SINGLE_SELECT" as const,
      config: {
        options: [
          { id: "a", label: "Same" },
          { id: "b", label: "same" },
        ],
      },
    };
    expect(coerceMcpValue(dup, "SAME", "me-id")).toEqual({
      error: "Two options have that label. Pass the option id.",
    });
    expect(coerceMcpValue(dup, "a", "me-id")).toEqual({ value: "a" });
  });

  it("MULTI_SELECT de-duplicates mixed ids and labels", () => {
    expect(coerceMcpValue(multi, ["o1", "high", "LOW", "o2"], "me")).toEqual({
      value: ["o1", "o2"],
    });
    expect(coerceMcpValue(multi, [], "me")).toEqual({ value: [] });
    expect(coerceMcpValue(multi, "o1", "me")).toEqual({
      error: "Value must be a list of option ids",
    });
    expect(coerceMcpValue(multi, ["o1", 3], "me")).toEqual({
      error: "Value must be a list of option ids",
    });
    expect(coerceMcpValue(multi, ["o1", "ghost"], "me")).toEqual({
      error: "Option not found. Use list_custom_fields to see the options.",
    });
  });

  it("DATE needs YYYY-MM-DD and becomes midnight UTC", () => {
    const date = { type: "DATE" as const, config: {} };
    expect(coerceMcpValue(date, "2026-12-05", "me")).toEqual({
      value: "2026-12-05T00:00:00.000Z",
    });
    const message = "DATE values are written as YYYY-MM-DD.";
    for (const bad of [
      "2026-12-05T10:00:00Z",
      "12/05/2026",
      "2026-02-30",
      "2026-13-01",
      20_261_205,
      null,
    ]) {
      expect(coerceMcpValue(date, bad, "me")).toEqual({ error: message });
    }
  });

  it("the DATE value is the one the validator stores", async () => {
    const date = { type: "DATE" as const, config: {} };
    const coerced = coerceMcpValue(date, "2026-12-05", "me");
    if (!("value" in coerced)) {
      throw new Error("expected a value");
    }
    expect(await validateCustomFieldValue(date, "ws", coerced.value)).toEqual({
      value: "2026-12-05T00:00:00.000Z",
    });
  });

  it("TEXT over 5000 is refused", () => {
    const text = { type: "TEXT" as const, config: {} };
    expect(TEXT_MAX).toBe(5000);
    expect(coerceMcpValue(text, "a".repeat(5000), "me")).toEqual({
      value: "a".repeat(5000),
    });
    expect(coerceMcpValue(text, "a".repeat(5001), "me")).toEqual({
      error: "TEXT values are at most 5000 characters.",
    });
    expect(coerceMcpValue(text, 12, "me")).toEqual({
      error: "Value must be text",
    });
  });

  it("PERSON me becomes the actor", () => {
    const person = { type: "PERSON" as const, config: {} };
    expect(coerceMcpValue(person, "me", "user-9")).toEqual({ value: "user-9" });
    expect(coerceMcpValue(person, " ME ", "user-9")).toEqual({
      value: "user-9",
    });
    expect(coerceMcpValue(person, "user-2", "user-9")).toEqual({
      value: "user-2",
    });
    for (const bad of ["", "   ", 5, ["u1"]]) {
      expect(coerceMcpValue(person, bad, "user-9")).toEqual({
        error: "PERSON values are a userId from list_members, or me.",
      });
    }
  });

  it("NUMBER rejects NaN and strings", () => {
    const number = { type: "NUMBER" as const, config: {} };
    expect(coerceMcpValue(number, 12.5, "me")).toEqual({ value: 12.5 });
    expect(coerceMcpValue(number, 0, "me")).toEqual({ value: 0 });
    for (const bad of [Number.NaN, "12", Number.POSITIVE_INFINITY, true]) {
      expect(coerceMcpValue(number, bad, "me")).toEqual({
        error: "Value must be a number",
      });
    }
  });

  it("CHECKBOX takes only booleans", () => {
    const box = { type: "CHECKBOX" as const, config: {} };
    expect(coerceMcpValue(box, false, "me")).toEqual({ value: false });
    expect(coerceMcpValue(box, "true", "me")).toEqual({
      error: "Value must be true or false",
    });
  });

  it("SINGLE_SELECT takes only a string", () => {
    expect(coerceMcpValue(select, 4, "me")).toEqual({
      error: "Value must be a single option id",
    });
  });
});

describe("FIELD_VALUE_MESSAGE_PATTERN", () => {
  it("matches the validator's messages and nothing else", () => {
    for (const message of [
      "Value must be text",
      "Value must be a number",
      "Value must be true or false",
      "Value must be a single option id",
      "Value must be a list of option ids",
      "Value must be a valid date",
      "Value must be a user id",
      "Value must be at least 3",
      "Value must be at least -2.5",
      "Value must be at most 10",
      "Not a valid option for this field",
      "User is not an active workspace member",
    ]) {
      expect(FIELD_VALUE_MESSAGE_PATTERN.test(message)).toBe(true);
    }
    for (const message of [
      "Value must be text; secret=abc",
      "Unsupported field type",
      "Value must be at least abc",
      "",
    ]) {
      expect(FIELD_VALUE_MESSAGE_PATTERN.test(message)).toBe(false);
    }
  });
});
