import { describe, expect, it } from "vitest";
import {
  headingTexts,
  isEmptyDoc,
  missingRequirements,
  REQUIRED_FIELD_KEYS,
  sectionText,
  templateRequirementsMessage,
  webCreateResult,
} from "@/lib/card-templates";

const text = (value: string) => ({ type: "text", text: value });
const p = (value?: string) => ({
  type: "paragraph",
  ...(value === undefined ? {} : { content: [text(value)] }),
});
const h = (level: number, value: string) => ({
  type: "heading",
  attrs: { level },
  content: [text(value)],
});
const doc = (...content: unknown[]) => ({ type: "doc", content });

const baseInput = {
  template: { body: null, requiredSections: [], requiredFields: [] },
  description: doc(p("x")),
  priority: "HIGH",
  dueDateEnd: "2026-12-10",
  assigneeIds: ["u1"],
  tagIds: ["t1"],
  setFieldIds: new Set<string>(),
  fieldNames: new Map<string, string>(),
};

describe("card template pure helpers", () => {
  it("an empty doc is empty", () => {
    expect(isEmptyDoc(undefined)).toBe(true);
    expect(isEmptyDoc(null)).toBe(true);
    expect(isEmptyDoc("")).toBe(true);
    expect(isEmptyDoc(doc())).toBe(true);
    expect(isEmptyDoc(doc(p(), p("   ")))).toBe(true);
    expect(isEmptyDoc(JSON.stringify(doc(p())))).toBe(true);
    expect(isEmptyDoc(doc(p("hello")))).toBe(false);
    expect(isEmptyDoc(doc(h(2, "Steps")))).toBe(false);
    expect(isEmptyDoc(doc({ type: "horizontalRule" }))).toBe(false);
    expect(isEmptyDoc({ not: "a doc" })).toBe(false);
  });

  it("a section ends at the next heading of the same or higher level", () => {
    const d = doc(
      p("intro"),
      h(2, "Steps"),
      p("one"),
      h(3, "Detail"),
      p("two"),
      h(2, "Expected"),
      p("three")
    );
    expect(sectionText(d, "Steps")).toBe("one Detail two");
    expect(sectionText(d, "  expected ")).toBe("three");
    expect(sectionText(d, "Nope")).toBeNull();
  });

  it("a heading inside a quote never starts a section", () => {
    const d = doc({ type: "blockquote", content: [h(2, "Steps"), p("x")] });
    expect(sectionText(d, "Steps")).toBeNull();
  });

  it("heading texts come from the top-level headings only", () => {
    const d = doc(
      h(2, "Steps"),
      { type: "blockquote", content: [h(2, "Hidden")] },
      h(3, "  Expected   result ")
    );
    expect(headingTexts(d)).toEqual(["Steps", "Expected result"]);
    expect(headingTexts(null)).toEqual([]);
  });

  it("a section equal to the template's text is missing", () => {
    const body = doc(h(2, "Steps"), p("Describe the steps"), h(2, "Goal"));
    const template = {
      body,
      requiredSections: ["Steps", "Goal", "Absent"],
      requiredFields: [],
    };
    // The skeleton itself: Steps equals the template text, Goal is empty.
    expect(
      missingRequirements({ ...baseInput, template, description: body })
    ).toEqual([
      { kind: "section", name: "Steps" },
      { kind: "section", name: "Goal" },
      { kind: "section", name: "Absent" },
    ]);
    // Filled in (different case and spacing around the heading still match).
    const filled = doc(
      h(2, "steps"),
      p("Click   the  button"),
      h(2, "Goal"),
      p("Be done")
    );
    expect(
      missingRequirements({ ...baseInput, template, description: filled })
    ).toEqual([{ kind: "section", name: "Absent" }]);
  });

  it("each required field key is checked", () => {
    const template = {
      body: null,
      requiredSections: [],
      requiredFields: [...REQUIRED_FIELD_KEYS],
    };
    expect(missingRequirements({ ...baseInput, template })).toEqual([]);
    expect(
      missingRequirements({
        ...baseInput,
        template,
        priority: "NONE",
        dueDateEnd: null,
        assigneeIds: [],
        tagIds: [],
      })
    ).toEqual([
      { kind: "field", name: "priority" },
      { kind: "field", name: "dueDate" },
      { kind: "field", name: "assignee" },
      { kind: "field", name: "tags" },
    ]);
  });

  it("a custom field requirement is met by a set value and ignored when the field is unknown", () => {
    const template = {
      body: null,
      requiredSections: [],
      requiredFields: ["customField:a", "customField:b", "customField:gone"],
    };
    const fieldNames = new Map([
      ["a", "Severity"],
      ["b", "Build"],
    ]);
    expect(
      missingRequirements({
        ...baseInput,
        template,
        fieldNames,
        setFieldIds: new Set(["a"]),
      })
    ).toEqual([{ kind: "customField", id: "b", name: "Build" }]);
  });

  it("the web message lists the missing names", () => {
    expect(
      templateRequirementsMessage([
        { kind: "section", name: "Acceptance criteria" },
        { kind: "field", name: "priority" },
        { kind: "field", name: "dueDate" },
        { kind: "customField", id: "a", name: "Severity" },
      ])
    ).toBe(
      "This card type's template needs: Acceptance criteria, Priority, Due date, Severity."
    );
  });

  it("the web create result swaps a template refusal for its message", () => {
    const missing = [{ kind: "field" as const, name: "tags" as const }];
    expect(
      webCreateResult({
        error: "This card type's template needs more: see missing.",
        code: "TEMPLATE_REQUIREMENTS",
        missing,
      })
    ).toEqual({ error: "This card type's template needs: Tags." });
    expect(webCreateResult({ error: "Tag not found" })).toEqual({
      error: "Tag not found",
    });
    expect(webCreateResult({ taskId: "t", created: true })).toEqual({
      taskId: "t",
      created: true,
    });
  });
});
