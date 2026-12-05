// Pure merge rules for partial edits of a task description (a Tiptap document).
// No database access: the service in lib/services/task-description-service.ts
// reads and writes the row, this module only decides what the new document is.

export type DocNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  text?: string;
  marks?: unknown[];
};

export type Doc = { type: "doc"; content: DocNode[] };

export const MAX_DESCRIPTION_JSON_LENGTH = 1_000_000;

export const DESCRIPTION_TOO_LONG_ERROR =
  "The description would be over 1,000,000 characters. Shorten it, or replace it with update_task.";
export const DESCRIPTION_UNREADABLE_ERROR =
  "This description can't be edited in parts. Replace it with update_task.";
export const SECTION_HEADING_ERROR =
  "The section heading must have 1 to 200 characters of text.";

export const MAX_SECTION_HEADING_LENGTH = 200;

export type SectionOutcome = "replaced" | "appended" | "created";

// A heading as it is shown: leading `#` characters and spaces dropped,
// whitespace collapsed, original case kept. Empty when no text is left.
export function normalizeHeading(raw: string): string {
  return raw
    .replace(/^[#\s]+/u, "")
    .replace(/\s+/gu, " ")
    .trim();
}

// What two headings are compared by.
export function headingKey(raw: string): string {
  return normalizeHeading(raw).toLowerCase();
}

// The text of a heading node: its text nodes joined with `@label` for each
// mention (the label is what the editor shows).
export function headingText(node: DocNode): string {
  if (node.type === "text") {
    return node.text ?? "";
  }
  if (node.type === "mention") {
    const label = node.attrs?.label ?? node.attrs?.id;
    return typeof label === "string" && label ? `@${label}` : "";
  }
  return (node.content ?? []).map(headingText).join("");
}

function isNode(value: unknown): value is DocNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

function toDoc(value: unknown): Doc | null {
  if (value === null || value === undefined) {
    return { type: "doc", content: [] };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const raw = value as { type?: unknown; content?: unknown };
  if (raw.type !== "doc") {
    return null;
  }
  if (raw.content === undefined) {
    return { type: "doc", content: [] };
  }
  if (!(Array.isArray(raw.content) && raw.content.every(isNode))) {
    return null;
  }
  return { type: "doc", content: raw.content as DocNode[] };
}

// The stored description as a document. The column holds either an object or a
// JSON string (the web editor saves a string). Null and "" are an empty
// document; anything that is not a document (including bad JSON) is null.
export function asDoc(stored: unknown): Doc | null {
  if (typeof stored === "string") {
    if (stored.trim() === "") {
      return { type: "doc", content: [] };
    }
    try {
      return toDoc(JSON.parse(stored));
    } catch {
      return null;
    }
  }
  return toDoc(stored);
}

function isEmptyParagraph(node: DocNode): boolean {
  return node.type === "paragraph" && (node.content ?? []).length === 0;
}

// Adds blocks after the last block. A document that is only one empty
// paragraph (what the editor saves for "nothing yet") is replaced instead.
export function appendBlocks(doc: Doc, blocks: DocNode[]): Doc {
  if (blocks.length === 0) {
    return doc;
  }
  if (doc.content.length === 1 && isEmptyParagraph(doc.content[0])) {
    return { type: "doc", content: [...blocks] };
  }
  return { type: "doc", content: [...doc.content, ...blocks] };
}

function levelOf(node: DocNode): number {
  const level = node.attrs?.level;
  return typeof level === "number" ? level : 1;
}

// Where a section sits in `doc.content`: `start` is its heading, `end` is the
// next heading of the same or a higher level (or the end of the document).
// Only top-level headings count, and the first one whose key matches wins.
// Null when no heading matches.
export function findSection(
  doc: Doc,
  heading: string
): { start: number; end: number } | null {
  const key = headingKey(heading);
  const start = doc.content.findIndex(
    (node) => node.type === "heading" && headingKey(headingText(node)) === key
  );
  if (start === -1) {
    return null;
  }
  const level = levelOf(doc.content[start]);
  const next = doc.content.findIndex(
    (node, i) => i > start && node.type === "heading" && levelOf(node) <= level
  );
  return { start, end: next === -1 ? doc.content.length : next };
}

// Edits one section: the blocks after the first top-level heading whose text
// matches `heading`, up to the next heading of the same or a higher level
// (a deeper heading stays inside). Headings nested in lists or quotes never
// start a section.
// - replace: swaps the section body, keeps the heading. `removed` is the old body.
// - append: adds the blocks at the end of the section body.
// - missing section: adds an H2 and the blocks at the end of the document (a
//   document that is only one empty paragraph has it replaced).
//   With no blocks left to add, nothing is created and the document is
//   returned as it is (outcome stays "created").
// A leading heading in `blocks` with the same key is dropped, so a caller that
// repeats the heading does not duplicate it.
// `heading` in the result is the heading's own text in the document, or the
// caller's normalized heading when the section was missing.
export function editSection(
  doc: Doc,
  heading: string,
  blocks: DocNode[],
  mode: "replace" | "append"
): {
  doc: Doc;
  outcome: SectionOutcome;
  removed: DocNode[];
  heading: string;
} {
  const key = headingKey(heading);
  const body =
    blocks.length > 0 &&
    blocks[0].type === "heading" &&
    headingKey(headingText(blocks[0])) === key
      ? blocks.slice(1)
      : blocks;

  const found = findSection(doc, heading);

  if (!found) {
    const display = normalizeHeading(heading);
    if (body.length === 0) {
      return { doc, outcome: "created", removed: [], heading: display };
    }
    const created: DocNode = {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: display }],
    };
    return {
      // Like a whole-document append: a lone empty paragraph is replaced.
      doc: appendBlocks(doc, [created, ...body]),
      outcome: "created",
      removed: [],
      heading: display,
    };
  }

  const { start, end } = found;
  // The heading as the document holds it (a leading `#` is part of its text),
  // with whitespace collapsed.
  const matched = headingText(doc.content[start]).replace(/\s+/gu, " ").trim();

  const head = doc.content.slice(0, start + 1);
  const tail = doc.content.slice(end);
  const current = doc.content.slice(start + 1, end);

  if (mode === "append") {
    return {
      doc: { type: "doc", content: [...head, ...current, ...body, ...tail] },
      outcome: "appended",
      removed: [],
      heading: matched,
    };
  }
  return {
    doc: { type: "doc", content: [...head, ...body, ...tail] },
    outcome: "replaced",
    removed: current,
    heading: matched,
  };
}
