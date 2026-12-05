// Card template types, limits, fixed text and the pure rules that decide what a
// card is missing. Pure and client-safe: no database import. The web shows
// `TemplateMissing[]` to the person who tried to create a card; MCP returns it
// as data.

import type { DocNode } from "@/lib/description-sections";
import {
  asDoc,
  findSection,
  headingKey,
  headingText,
  normalizeHeading,
} from "@/lib/description-sections";
import type { TaskType } from "@/lib/task-types";

export const TEMPLATE_REQUIREMENTS_CODE = "TEMPLATE_REQUIREMENTS";
export const TEMPLATE_REQUIREMENTS_ERROR =
  "This card type's template needs more: see missing.";

// The built-in fields a template can require. A custom field is required with
// `customField:<id>`.
export const REQUIRED_FIELD_KEYS = [
  "priority",
  "dueDate",
  "assignee",
  "tags",
] as const;
export const CUSTOM_FIELD_KEY_PREFIX = "customField:";

export const TEMPLATE_NAME_MAX = 80;
export const MAX_REQUIRED_SECTIONS = 20;
export const SECTION_NAME_MAX = 200;
export const TEMPLATE_BODY_MAX_JSON = 100_000;

// One thing a card is missing for its type's template. A `section` is a
// heading the description must hold with its own text; a `field` is one of the
// built-in fields; a `customField` is named by id and by its display name.
export type TemplateMissing =
  | { kind: "section"; name: string }
  | { kind: "field"; name: "priority" | "dueDate" | "assignee" | "tags" }
  | { kind: "customField"; id: string; name: string };

// What the settings pages show for one template. `stale` is true when a
// required custom field is gone, archived or no longer applies here: such a
// requirement is ignored at create, and the admin should remove it.
export type CardTemplateView = {
  id: string;
  scope: "project" | "workspace";
  type: TaskType;
  name: string;
  body: unknown;
  requiredSections: string[];
  requiredFields: string[];
  enforce: boolean;
  stale: boolean;
  updatedAt: string;
};

const collapse = (value: string) => value.replace(/\s+/gu, " ").trim();

function isBlankNode(node: DocNode): boolean {
  if (node.type === "text") {
    return (node.text ?? "").trim() === "";
  }
  return node.type === "paragraph" && (node.content ?? []).every(isBlankNode);
}

// A description with nothing in it: absent, null, an empty string, or a
// document made only of paragraphs with no text. Anything that is not a
// document is left alone (not empty).
export function isEmptyDoc(doc: unknown): boolean {
  if (doc === undefined || doc === null) {
    return true;
  }
  const parsed = asDoc(doc);
  return parsed?.content.every(isBlankNode) ?? false;
}

// Blocks that hold inline content directly (their children join without a
// separator, so a bold word in the middle of a word stays one word).
const INLINE_PARENTS = new Set(["paragraph", "heading", "codeBlock"]);

function nodeText(node: DocNode): string {
  if (node.type === "text" || node.type === "mention") {
    return headingText(node);
  }
  if (node.type === "hardBreak") {
    return " ";
  }
  return (node.content ?? [])
    .map(nodeText)
    .join(INLINE_PARENTS.has(node.type) ? "" : " ");
}

// The text of one section, whitespace collapsed: the blocks after the heading
// up to the next heading of the same or a higher level (the rule of
// lib/description-sections.ts). Null when no heading has that text.
export function sectionText(doc: unknown, heading: string): string | null {
  const parsed = asDoc(doc);
  if (!parsed) {
    return null;
  }
  const found = findSection(parsed, heading);
  if (!found) {
    return null;
  }
  return collapse(
    parsed.content
      .slice(found.start + 1, found.end)
      .map(nodeText)
      .join(" ")
  );
}

// The top-level heading texts of a document, in order and without repeats
// (compared the way sections are). What the template editor offers as
// required sections.
export function headingTexts(doc: unknown): string[] {
  const parsed = asDoc(doc);
  if (!parsed) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const node of parsed.content) {
    if (node.type !== "heading") {
      continue;
    }
    const text = normalizeHeading(headingText(node));
    const key = headingKey(text);
    if (text && !seen.has(key)) {
      seen.add(key);
      out.push(text);
    }
  }
  return out;
}

export type MissingInput = {
  template: {
    body: unknown;
    requiredSections: string[];
    requiredFields: string[];
  };
  description: unknown;
  priority: string;
  dueDateEnd: string | null;
  assigneeIds: string[];
  tagIds: string[];
  // Custom fields that have a value (given, or a default).
  setFieldIds: Set<string>;
  // Name of each custom field that still applies. A `customField:<id>`
  // requirement whose id is not here (deleted, archived, out of scope) is
  // ignored.
  fieldNames: Map<string, string>;
};

// What a card lacks for its template. A required section is missing when the
// description has no such heading, the text under it is empty, or it is just
// the template's own text (a prefilled skeleton does not pass).
export function missingRequirements(input: MissingInput): TemplateMissing[] {
  const { template } = input;
  const missing: TemplateMissing[] = [];

  for (const name of template.requiredSections) {
    const mine = sectionText(input.description, name);
    const skeleton = sectionText(template.body, name);
    if (
      mine === null ||
      mine === "" ||
      (skeleton !== null && mine === skeleton)
    ) {
      missing.push({ kind: "section", name });
    }
  }

  for (const key of template.requiredFields) {
    if (key === "priority") {
      if (input.priority === "NONE") {
        missing.push({ kind: "field", name: "priority" });
      }
    } else if (key === "dueDate") {
      if (!input.dueDateEnd) {
        missing.push({ kind: "field", name: "dueDate" });
      }
    } else if (key === "assignee") {
      if (input.assigneeIds.length === 0) {
        missing.push({ kind: "field", name: "assignee" });
      }
    } else if (key === "tags") {
      if (input.tagIds.length === 0) {
        missing.push({ kind: "field", name: "tags" });
      }
    } else if (key.startsWith(CUSTOM_FIELD_KEY_PREFIX)) {
      const id = key.slice(CUSTOM_FIELD_KEY_PREFIX.length);
      const name = input.fieldNames.get(id);
      if (name !== undefined && !input.setFieldIds.has(id)) {
        missing.push({ kind: "customField", id, name });
      }
    }
  }
  return missing;
}

const FIELD_LABELS = {
  priority: "Priority",
  dueDate: "Due date",
  assignee: "Assignee",
  tags: "Tags",
} as const;

// The text the web shows: "This card type's template needs: A, Priority."
export function templateRequirementsMessage(
  missing: TemplateMissing[]
): string {
  const names = missing.map((m) =>
    m.kind === "field" ? FIELD_LABELS[m.name] : m.name
  );
  return `This card type's template needs: ${names.join(", ")}.`;
}

// The web has no use for the machine-readable list: a template refusal becomes
// its sentence, every other result is returned as it is.
export function webCreateResult<
  T extends
    | { taskId: string; created: boolean }
    | { error: string; code?: string; missing?: TemplateMissing[] },
>(result: T): T | { error: string } {
  if (
    "code" in result &&
    result.code === TEMPLATE_REQUIREMENTS_CODE &&
    result.missing
  ) {
    return { error: templateRequirementsMessage(result.missing) };
  }
  return result;
}
