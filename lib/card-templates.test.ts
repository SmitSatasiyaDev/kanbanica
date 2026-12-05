import { describe, expect, it } from "vitest";
import { MAX_DOC_DEPTH, validateTiptapDoc } from "@/lib/mcp/tiptap-validate";
import {
  cleanTemplateBody,
  headingTexts,
  isEmptyDoc,
  missingRequirements,
  quickAddError,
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
      "This card type's template needs: add your own text under Acceptance criteria; set Priority, Due date, Severity."
    );
  });

  it("the web message names only what is missing", () => {
    expect(
      templateRequirementsMessage([
        { kind: "section", name: "Steps to reproduce" },
        { kind: "section", name: "Expected result" },
      ])
    ).toBe(
      "This card type's template needs: add your own text under Steps to reproduce, Expected result."
    );
    expect(templateRequirementsMessage([{ kind: "field", name: "tags" }])).toBe(
      "This card type's template needs: set Tags."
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
    ).toEqual({ error: "This card type's template needs: set Tags." });
    expect(webCreateResult({ error: "Tag not found" })).toEqual({
      error: "Tag not found",
    });
    expect(webCreateResult({ taskId: "t", created: true })).toEqual({
      taskId: "t",
      created: true,
    });
  });
});

describe("cleanTemplateBody", () => {
  const link = (attrs: Record<string, unknown>) => ({
    type: "text",
    text: "docs",
    marks: [{ type: "link", attrs }, { type: "bold" }],
  });

  // What the description editor really emits (TextAlign, LINK_OPTIONS and the
  // ordered list's type attribute).
  const editorDoc = doc(
    {
      type: "heading",
      attrs: { textAlign: null, level: 2 },
      content: [text("Steps")],
    },
    {
      type: "paragraph",
      attrs: { textAlign: "center" },
      content: [
        link({
          href: "https://example.test",
          target: "_blank",
          rel: "noopener noreferrer nofollow",
          class: "text-primary underline",
        }),
      ],
    },
    {
      type: "orderedList",
      attrs: { start: 1, type: null },
      content: [{ type: "listItem", content: [p("one")] }],
    }
  );

  it("drops what a link or an ordered list may not carry and keeps alignment", () => {
    expect(cleanTemplateBody(editorDoc)).toEqual(
      doc(
        {
          type: "heading",
          attrs: { textAlign: null, level: 2 },
          content: [text("Steps")],
        },
        {
          type: "paragraph",
          attrs: { textAlign: "center" },
          content: [
            {
              type: "text",
              text: "docs",
              marks: [
                { type: "link", attrs: { href: "https://example.test" } },
                { type: "bold" },
              ],
            },
          ],
        },
        {
          type: "orderedList",
          attrs: { start: 1 },
          content: [{ type: "listItem", content: [p("one")] }],
        }
      )
    );
  });

  it("makes what the editor emits pass the server's check", () => {
    expect(
      validateTiptapDoc(cleanTemplateBody(editorDoc), { mode: "description" })
        .ok
    ).toBe(true);
  });

  it("leaves other attributes alone, so the check can refuse them", () => {
    const odd = doc({ type: "paragraph", attrs: { onclick: "x" } });
    expect(cleanTemplateBody(odd)).toEqual(odd);
  });

  it("does not change the document it is given", () => {
    const copy = JSON.stringify(editorDoc);
    cleanTemplateBody(editorDoc);
    expect(JSON.stringify(editorDoc)).toBe(copy);
  });

  it("cuts a document nested far past the limit instead of recursing through it", () => {
    let inner: unknown = p("deep");
    for (let i = 0; i < 50_000; i++) {
      inner = { type: "blockquote", content: [inner] };
    }
    const cleaned = cleanTemplateBody(doc(inner));
    expect(validateTiptapDoc(cleaned, { mode: "description" }).ok).toBe(false);
    let depth = 0;
    let node = cleaned as { content?: unknown[] } | undefined;
    while (node?.content?.[0]) {
      depth += 1;
      node = node.content[0] as { content?: unknown[] };
    }
    expect(depth).toBeLessThanOrEqual(MAX_DOC_DEPTH + 1);
  });
});

describe("quickAddError", () => {
  it("points a template refusal about sections to the full create form", () => {
    const refusal = templateRequirementsMessage([
      { kind: "section", name: "Steps to reproduce" },
    ]);
    expect(quickAddError(refusal)).toBe(
      `${refusal} Use the full create form to fill the required sections.`
    );
  });

  it("leaves a refusal about fields alone (the quick add can set those)", () => {
    const refusal = templateRequirementsMessage([
      { kind: "field", name: "priority" },
    ]);
    expect(quickAddError(refusal)).toBe(refusal);
  });

  it("leaves every other error alone", () => {
    expect(quickAddError("You can't create tasks here.")).toBe(
      "You can't create tasks here."
    );
  });
});
