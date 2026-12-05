import { describe, expect, it } from "vitest";
import {
  normalizeStatusChoice,
  STATUS_CHOICE_DEFAULT,
  statusChoiceInput,
  templateChoiceValue,
} from "@/lib/status-choice";

const sources = ["8d1c0c1e-aaaa", "2f7b9d30-bbbb"];

describe("status choice", () => {
  it("defaults to the default template", () => {
    expect(STATUS_CHOICE_DEFAULT).toBe("template:default");
    expect(templateChoiceValue("full_workflow")).toBe("template:full_workflow");
  });

  it("keeps a known template value", () => {
    expect(normalizeStatusChoice("template:full_workflow", sources)).toBe(
      "template:full_workflow"
    );
    expect(normalizeStatusChoice("template:default", [])).toBe(
      "template:default"
    );
  });

  it("keeps a value that is a current copy source", () => {
    expect(normalizeStatusChoice("2f7b9d30-bbbb", sources)).toBe(
      "2f7b9d30-bbbb"
    );
  });

  it("falls back to the default for a source that vanished or an unknown template", () => {
    expect(normalizeStatusChoice("gone", sources)).toBe("template:default");
    expect(normalizeStatusChoice("template:nope", sources)).toBe(
      "template:default"
    );
    expect(normalizeStatusChoice("", sources)).toBe("template:default");
  });

  it("sends statusTemplate for a template and never copyStatusesFrom", () => {
    const input = statusChoiceInput("template:full_workflow", sources);
    expect(input).toEqual({ statusTemplate: "full_workflow" });
    expect("copyStatusesFrom" in input).toBe(false);
  });

  it("sends copyStatusesFrom for a source and never statusTemplate", () => {
    const input = statusChoiceInput("8d1c0c1e-aaaa", sources);
    expect(input).toEqual({ copyStatusesFrom: "8d1c0c1e-aaaa" });
    expect("statusTemplate" in input).toBe(false);
  });

  it("sends the default template for a stale source", () => {
    expect(statusChoiceInput("gone", sources)).toEqual({
      statusTemplate: "default",
    });
  });
});
