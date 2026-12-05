import { describe, expect, it } from "vitest";
import type { Doc, DocNode } from "@/lib/description-sections";
import {
  appendBlocks,
  asDoc,
  editSection,
  headingKey,
  headingText,
  normalizeHeading,
} from "@/lib/description-sections";

const text = (value: string): DocNode => ({ type: "text", text: value });
const para = (value: string): DocNode => ({
  type: "paragraph",
  content: [text(value)],
});
const heading = (level: number, value: string): DocNode => ({
  type: "heading",
  attrs: { level },
  content: [text(value)],
});
const doc = (...content: DocNode[]): Doc => ({ type: "doc", content });

describe("normalizeHeading and headingKey", () => {
  it("strips leading # characters and spaces and collapses whitespace", () => {
    expect(normalizeHeading("  ## Test   Plan  ")).toBe("Test Plan");
    expect(headingKey("  ## Test   Plan  ")).toBe("test plan");
  });

  it("returns an empty string when no text is left", () => {
    expect(normalizeHeading("###  ")).toBe("");
    expect(headingKey("   ")).toBe("");
  });
});

describe("headingText", () => {
  it("heading text joins text nodes and mention labels", () => {
    const node: DocNode = {
      type: "heading",
      attrs: { level: 2 },
      content: [
        text("Ask "),
        { type: "mention", attrs: { id: "u1", label: "Dana" } },
        text(" now"),
      ],
    };
    expect(headingText(node)).toBe("Ask @Dana now");
  });
});

describe("asDoc", () => {
  it("asDoc: null is empty, an unparseable string is null", () => {
    expect(asDoc(null)).toEqual({ type: "doc", content: [] });
    expect(asDoc(undefined)).toEqual({ type: "doc", content: [] });
    expect(asDoc("")).toEqual({ type: "doc", content: [] });
    expect(asDoc("{not json")).toBeNull();
    expect(asDoc(42)).toBeNull();
    expect(asDoc({ type: "paragraph" })).toBeNull();
    expect(asDoc({ type: "doc", content: "nope" })).toBeNull();
  });

  it("reads an object and a stringified document alike", () => {
    const d = doc(para("hi"));
    expect(asDoc(d)).toEqual(d);
    expect(asDoc(JSON.stringify(d))).toEqual(d);
  });
});

describe("appendBlocks", () => {
  it("appendBlocks adds after the last block", () => {
    const result = appendBlocks(doc(para("a"), para("b")), [para("c")]);
    expect(result.content.map((n) => n.content?.[0]?.text)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("appendBlocks replaces a lone empty paragraph", () => {
    const result = appendBlocks(doc({ type: "paragraph" }), [para("c")]);
    expect(result.content).toEqual([para("c")]);
  });

  it("does not change the input document", () => {
    const original = doc(para("a"));
    appendBlocks(original, [para("b")]);
    expect(original.content).toHaveLength(1);
  });
});

describe("editSection", () => {
  it("finds the first heading by text, any level, case-insensitive, ignoring leading #", () => {
    const source = doc(
      heading(1, "Intro"),
      heading(3, "Test plan"),
      para("first"),
      heading(2, "Test plan"),
      para("second")
    );
    const { doc: result, outcome } = editSection(
      source,
      "## TEST PLAN",
      [para("new")],
      "replace"
    );
    expect(outcome).toBe("replaced");
    expect(result.content).toEqual([
      heading(1, "Intro"),
      heading(3, "Test plan"),
      para("new"),
      heading(2, "Test plan"),
      para("second"),
    ]);
  });

  it("a section ends at the next heading of the same or a higher level", () => {
    const source = doc(
      heading(2, "A"),
      para("a1"),
      heading(2, "B"),
      para("b1"),
      heading(1, "C"),
      para("c1")
    );
    const first = editSection(source, "A", [para("x")], "replace");
    expect(first.removed).toEqual([para("a1")]);
    // A higher-level heading also ends the section.
    const second = editSection(source, "B", [para("y")], "replace");
    expect(second.removed).toEqual([para("b1")]);
    expect(second.doc.content.at(-2)).toEqual(heading(1, "C"));
  });

  it("a deeper heading stays inside the section", () => {
    const source = doc(
      heading(2, "Plan"),
      para("p1"),
      heading(3, "Sub"),
      para("s1"),
      heading(2, "Next")
    );
    const { doc: result, removed } = editSection(
      source,
      "Plan",
      [para("new")],
      "replace"
    );
    expect(removed).toEqual([para("p1"), heading(3, "Sub"), para("s1")]);
    expect(result.content).toEqual([
      heading(2, "Plan"),
      para("new"),
      heading(2, "Next"),
    ]);
  });

  it("replace keeps the heading and returns the old body as removed", () => {
    const source = doc(heading(2, "Plan"), para("old"), para("older"));
    const {
      doc: result,
      removed,
      outcome,
    } = editSection(source, "plan", [para("new")], "replace");
    expect(outcome).toBe("replaced");
    expect(removed).toEqual([para("old"), para("older")]);
    expect(result.content[0]).toEqual(heading(2, "Plan"));
    expect(result.content).toHaveLength(2);
  });

  it("append adds at the end of the section", () => {
    const source = doc(
      heading(2, "Plan"),
      para("p1"),
      heading(3, "Sub"),
      para("s1"),
      heading(2, "Next"),
      para("n1")
    );
    const {
      doc: result,
      removed,
      outcome,
    } = editSection(source, "Plan", [para("added")], "append");
    expect(outcome).toBe("appended");
    expect(removed).toEqual([]);
    expect(result.content).toEqual([
      heading(2, "Plan"),
      para("p1"),
      heading(3, "Sub"),
      para("s1"),
      para("added"),
      heading(2, "Next"),
      para("n1"),
    ]);
  });

  it("returns the matched document heading, or the caller's trimmed one when created", () => {
    const source = doc(heading(2, "Test Plan"), para("old"));
    expect(
      editSection(source, "## test plan", [para("n")], "replace").heading
    ).toBe("Test Plan");
    expect(
      editSection(source, "  ## Risks  ", [para("n")], "append").heading
    ).toBe("Risks");
  });

  it("returns a matched heading as written: a leading # stays, spaces collapse", () => {
    const source = doc(heading(2, "#1   Plan"), para("old"));
    expect(
      editSection(source, "1 plan", [para("n")], "replace").heading
    ).toBe("#1 Plan");
  });

  it("empty content on a missing section changes nothing", () => {
    const source = doc(heading(1, "Intro"), para("hi"));
    for (const mode of ["replace", "append"] as const) {
      const result = editSection(source, "Risks", [], mode);
      expect(result.doc).toEqual(source);
      expect(result.outcome).toBe("created");
      expect(result.removed).toEqual([]);
    }
    // Content that is only the repeated heading is empty too.
    expect(
      editSection(source, "Risks", [heading(2, "risks")], "replace").doc
    ).toEqual(source);
  });

  it("empty content on an existing section still replaces or keeps it", () => {
    const source = doc(heading(2, "Plan"), para("old"));
    const cleared = editSection(source, "Plan", [], "replace");
    expect(cleared.doc.content).toEqual([heading(2, "Plan")]);
    expect(cleared.removed).toEqual([para("old")]);
    expect(editSection(source, "Plan", [], "append").doc).toEqual(source);
  });

  it("a section created on a lone empty paragraph replaces that paragraph", () => {
    const { doc: result, outcome } = editSection(
      doc({ type: "paragraph" }),
      "Risks",
      [para("none")],
      "replace"
    );
    expect(outcome).toBe("created");
    expect(result.content).toEqual([heading(2, "Risks"), para("none")]);
  });

  it("a missing section is added as an H2 at the end", () => {
    const source = doc(heading(1, "Intro"), para("hi"));
    const {
      doc: result,
      outcome,
      removed,
    } = editSection(
      source,
      "  ## Risks  and   limits ",
      [para("none")],
      "replace"
    );
    expect(outcome).toBe("created");
    expect(removed).toEqual([]);
    expect(result.content).toEqual([
      heading(1, "Intro"),
      para("hi"),
      heading(2, "Risks and limits"),
      para("none"),
    ]);
  });

  it("a leading heading in the content with the same key is dropped", () => {
    const source = doc(heading(2, "Plan"), para("old"));
    const { doc: result } = editSection(
      source,
      "Plan",
      [heading(2, "plan"), para("new")],
      "replace"
    );
    expect(result.content).toEqual([heading(2, "Plan"), para("new")]);

    const created = editSection(
      doc(para("x")),
      "Plan",
      [heading(1, "# Plan"), para("new")],
      "append"
    );
    expect(created.doc.content).toEqual([
      para("x"),
      heading(2, "Plan"),
      para("new"),
    ]);

    // A heading with another key is content, not a repeat.
    const kept = editSection(
      source,
      "Plan",
      [heading(3, "Other"), para("new")],
      "replace"
    );
    expect(kept.doc.content).toEqual([
      heading(2, "Plan"),
      heading(3, "Other"),
      para("new"),
    ]);
  });

  it("headings inside lists or quotes are not section starts", () => {
    const nested: DocNode = {
      type: "blockquote",
      content: [heading(2, "Plan"), para("quoted")],
    };
    const source = doc(nested, para("tail"));
    const { doc: result, outcome } = editSection(
      source,
      "Plan",
      [para("new")],
      "replace"
    );
    expect(outcome).toBe("created");
    expect(result.content[0]).toEqual(nested);
    expect(result.content).toHaveLength(4);
  });
});
