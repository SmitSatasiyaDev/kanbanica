import { describe, expect, it } from "vitest";
import {
  cleanTemplateBody,
  descriptionForType,
  editorSnapshot,
  requiredSummary,
  splitRequiredFields,
  templateBodyJson,
  templateForType,
  usableSections,
  withoutUploads,
} from "./card-template-ui";
import type { CardTemplateView } from "./card-templates";

const heading = (text: string, level = 2) => ({
  type: "heading",
  attrs: { level },
  content: [{ type: "text", text }],
});
const para = (text?: string) => ({
  type: "paragraph",
  ...(text ? { content: [{ type: "text", text }] } : {}),
});
const doc = (...content: unknown[]) => ({ type: "doc", content });

const bugBody = doc(
  heading("Steps to reproduce"),
  para(),
  heading("Expected result"),
  para()
);

function template(overrides: Partial<CardTemplateView> = {}): CardTemplateView {
  return {
    id: "t1",
    scope: "project",
    type: "bug",
    name: "Bug report",
    body: bugBody,
    requiredSections: ["Steps to reproduce"],
    requiredFields: ["priority"],
    enforce: true,
    stale: false,
    updatedAt: "2026-12-06T00:00:00.000Z",
    ...overrides,
  };
}

describe("templateForType", () => {
  it("finds the effective template of a type", () => {
    const list = [template(), template({ id: "t2", type: "feature" })];
    expect(templateForType(list, "feature")?.id).toBe("t2");
  });

  it("is undefined when the type has none", () => {
    expect(templateForType([template()], "chore")).toBeUndefined();
  });
});

describe("templateBodyJson", () => {
  it("is the body as the editor's JSON string", () => {
    expect(templateBodyJson(template())).toBe(JSON.stringify(bugBody));
  });

  it("is empty for a template with no body or no template", () => {
    expect(templateBodyJson(template({ body: null }))).toBe("");
    expect(templateBodyJson(undefined)).toBe("");
  });
});

describe("descriptionForType", () => {
  const bug = template();
  const feature = template({
    id: "t2",
    type: "feature",
    body: doc(heading("Goal"), para()),
  });

  it("prefills an empty description", () => {
    const out = descriptionForType({
      current: "",
      lastPrefill: null,
      next: bug,
    });
    expect(out.changed).toBe(true);
    expect(out.json).toBe(JSON.stringify(bugBody));
    expect(out.prefill).toBe(JSON.stringify(bugBody));
  });

  it("treats a document with only blank paragraphs as empty", () => {
    const blank = JSON.stringify(doc(para()));
    const out = descriptionForType({
      current: blank,
      lastPrefill: null,
      next: bug,
    });
    expect(out.changed).toBe(true);
    expect(out.json).toBe(JSON.stringify(bugBody));
  });

  it("swaps a description that still equals the previous prefill", () => {
    const prefill = JSON.stringify(bugBody);
    const out = descriptionForType({
      current: prefill,
      lastPrefill: prefill,
      next: feature,
    });
    expect(out.changed).toBe(true);
    expect(out.json).toBe(JSON.stringify(feature.body));
  });

  it("empties an untouched prefill when the new type has no template", () => {
    const prefill = JSON.stringify(bugBody);
    const out = descriptionForType({
      current: prefill,
      lastPrefill: prefill,
      next: undefined,
    });
    expect(out.changed).toBe(true);
    expect(out.json).toBe("");
    expect(out.prefill).toBeNull();
  });

  it("keeps text the person wrote", () => {
    const mine = JSON.stringify(doc(para("Login fails")));
    const out = descriptionForType({
      current: mine,
      lastPrefill: JSON.stringify(bugBody),
      next: feature,
    });
    expect(out.changed).toBe(false);
    expect(out.json).toBe(mine);
  });

  it("keeps an edited prefill", () => {
    const edited = JSON.stringify(
      doc(heading("Steps to reproduce"), para("Open the app"))
    );
    const out = descriptionForType({
      current: edited,
      lastPrefill: JSON.stringify(bugBody),
      next: feature,
    });
    expect(out.changed).toBe(false);
  });

  it("changes nothing when an empty description meets a type with no template", () => {
    const out = descriptionForType({
      current: "",
      lastPrefill: null,
      next: undefined,
    });
    expect(out.changed).toBe(false);
    expect(out.json).toBe("");
  });
});

describe("usableSections", () => {
  it("keeps selected headings that are still in the body, with the body's text", () => {
    expect(
      usableSections(bugBody, ["steps to reproduce", "Expected result"])
    ).toEqual(["Steps to reproduce", "Expected result"]);
  });

  it("drops a selected heading that is gone", () => {
    expect(usableSections(bugBody, ["Steps to reproduce", "Notes"])).toEqual([
      "Steps to reproduce",
    ]);
  });

  it("is empty without a body", () => {
    expect(usableSections(null, ["Steps to reproduce"])).toEqual([]);
  });
});

describe("splitRequiredFields", () => {
  const fields = [
    { id: "f1", name: "Severity" },
    { id: "f2", name: "Browser" },
  ];

  it("separates built-in keys, live custom fields and ones that no longer apply", () => {
    const out = splitRequiredFields(
      ["priority", "tags", "customField:f1", "customField:gone"],
      fields
    );
    expect(out.builtIn).toEqual(["priority", "tags"]);
    expect(out.custom).toEqual(["f1"]);
    expect(out.stale).toEqual(["gone"]);
  });

  it("ignores unknown keys", () => {
    const out = splitRequiredFields(["nonsense"], fields);
    expect(out).toEqual({ builtIn: [], custom: [], stale: [] });
  });
});

describe("requiredSummary", () => {
  const names = new Map([["f1", "Severity"]]);

  it("lists sections, fields and custom field names in that order", () => {
    const t = template({
      requiredSections: ["Steps to reproduce", "Expected result"],
      requiredFields: ["priority", "dueDate", "customField:f1"],
    });
    expect(requiredSummary(t, names)).toBe(
      "Steps to reproduce, Expected result, Priority, Due date, Severity"
    );
  });

  it("skips a custom field that no longer applies", () => {
    const t = template({
      requiredSections: [],
      requiredFields: ["customField:gone", "assignee"],
    });
    expect(requiredSummary(t, names)).toBe("Assignee");
  });

  it("is null when nothing is required", () => {
    const t = template({ requiredSections: [], requiredFields: [] });
    expect(requiredSummary(t, names)).toBeNull();
  });
});

describe("cleanTemplateBody", () => {
  it("drops the attributes the editor adds that a template body may not hold", () => {
    const input = doc(
      {
        type: "heading",
        attrs: { textAlign: null, level: 2 },
        content: [{ type: "text", text: "Steps" }],
      },
      {
        type: "paragraph",
        attrs: { textAlign: null },
        content: [
          {
            type: "text",
            text: "docs",
            marks: [
              {
                type: "link",
                attrs: {
                  href: "https://example.test",
                  target: "_blank",
                  rel: "noopener noreferrer nofollow",
                  class: "text-primary",
                },
              },
              { type: "bold" },
            ],
          },
        ],
      },
      {
        type: "orderedList",
        attrs: { start: 1, type: null },
        content: [{ type: "listItem", content: [para("one")] }],
      }
    );
    expect(cleanTemplateBody(input)).toEqual(
      doc(
        heading("Steps"),
        {
          type: "paragraph",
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
          content: [{ type: "listItem", content: [para("one")] }],
        }
      )
    );
  });

  it("keeps the attributes a template body may hold", () => {
    const input = doc(
      {
        type: "codeBlock",
        attrs: { language: null },
        content: [{ type: "text", text: "x" }],
      },
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { checked: false }, content: [para("a")] },
        ],
      }
    );
    expect(cleanTemplateBody(input)).toEqual(input);
  });

  it("does not change the document it is given", () => {
    const input = doc({ type: "paragraph", attrs: { textAlign: null } });
    const copy = JSON.stringify(input);
    cleanTemplateBody(input);
    expect(JSON.stringify(input)).toBe(copy);
  });
});

describe("withoutUploads", () => {
  it("removes image and file nodes at any depth and keeps the rest", () => {
    const input = doc(
      heading("Steps to reproduce"),
      para("Open the app"),
      { type: "noteImage", attrs: { key: null } },
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [para("one"), { type: "noteFile", attrs: {} }],
          },
        ],
      }
    );
    expect(withoutUploads(input)).toEqual(
      doc(heading("Steps to reproduce"), para("Open the app"), {
        type: "bulletList",
        content: [{ type: "listItem", content: [para("one")] }],
      })
    );
  });

  it("does not change the document it is given", () => {
    const input = doc(para("a"), { type: "noteImage" });
    const copy = JSON.stringify(input);
    withoutUploads(input);
    expect(JSON.stringify(input)).toBe(copy);
  });
});

describe("editorSnapshot", () => {
  it("does not depend on key order or on the order of the picks", () => {
    const a = editorSnapshot({
      name: "Bug report",
      body: { type: "doc", content: [] },
      sections: ["B", "A"],
      fields: ["tags", "priority"],
      enforce: true,
    });
    const b = editorSnapshot({
      enforce: true,
      fields: ["priority", "tags"],
      sections: ["A", "B"],
      body: { content: [], type: "doc" },
      name: "Bug report",
    });
    expect(a).toBe(b);
  });

  it("changes when the name or the switch changes", () => {
    const base = {
      name: "Bug report",
      body: null,
      sections: [],
      fields: [],
      enforce: false,
    };
    expect(editorSnapshot(base)).not.toBe(
      editorSnapshot({ ...base, name: "Bug" })
    );
    expect(editorSnapshot(base)).not.toBe(
      editorSnapshot({ ...base, enforce: true })
    );
  });
});
