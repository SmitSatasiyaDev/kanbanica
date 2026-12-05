// Pure rules behind the card template settings pages and the create modal.
// No database access, so client components can import it.

import type { CardTemplateView } from "@/lib/card-templates";
import {
  CUSTOM_FIELD_KEY_PREFIX,
  headingTexts,
  isEmptyDoc,
  REQUIRED_FIELD_KEYS,
} from "@/lib/card-templates";
import { headingKey } from "@/lib/description-sections";
import { tiptapHasContent } from "@/lib/notes";
import type { TaskType } from "@/lib/task-types";

type BuiltInKey = (typeof REQUIRED_FIELD_KEYS)[number];

// The built-in fields a template can require, as the person reads them.
export const REQUIRED_FIELD_LABELS: Record<BuiltInKey, string> = {
  priority: "Priority",
  dueDate: "Due date",
  assignee: "Assignee",
  tags: "Tags",
};

function isBuiltInKey(key: string): key is BuiltInKey {
  return REQUIRED_FIELD_KEYS.some((known) => known === key);
}

// The template a new card of this type starts from (the project's own, else
// the workspace's), or undefined.
export function templateForType(
  templates: CardTemplateView[],
  type: TaskType
): CardTemplateView | undefined {
  return templates.find((template) => template.type === type);
}

// A template body as the description editor's value: a JSON string. A template
// with no text in it (or no template) is the empty string.
export function templateBodyJson(
  template: Pick<CardTemplateView, "body"> | undefined
): string {
  if (!template || template.body === null || template.body === undefined) {
    return "";
  }
  return isEmptyDoc(template.body) ? "" : JSON.stringify(template.body);
}

// What the create modal's description should be after the Type changes. The
// new type's template replaces it only while the person has not written
// anything: it is empty, or still exactly the text a template put there.
// `prefill` is the text the modal now holds from a template, or null.
export function descriptionForType(input: {
  current: string;
  lastPrefill: string | null;
  next: Pick<CardTemplateView, "body"> | undefined;
}): { json: string; prefill: string | null; changed: boolean } {
  const untouched =
    !tiptapHasContent(parseJson(input.current)) ||
    (input.lastPrefill !== null && input.current === input.lastPrefill);
  if (!untouched) {
    return { json: input.current, prefill: input.lastPrefill, changed: false };
  }
  const json = templateBodyJson(input.next);
  return {
    json,
    prefill: json === "" ? null : json,
    changed: json !== input.current,
  };
}

// The only attributes a template body may carry (the shape the server checks:
// lib/mcp/tiptap-validate.ts). The editor adds more (`textAlign` on every
// paragraph and heading, `class`, `target` and `rel` on links), which the
// server would refuse, so they are dropped before a template is saved.
const NODE_ATTRS: Record<string, string[]> = {
  heading: ["level"],
  orderedList: ["start"],
  codeBlock: ["language"],
  taskItem: ["checked"],
};
const MARK_ATTRS: Record<string, string[]> = { link: ["href"] };

function pick(
  attrs: unknown,
  allowed: string[] | undefined
): Record<string, unknown> | undefined {
  if (!attrs || typeof attrs !== "object" || !allowed) {
    return undefined;
  }
  const kept = Object.fromEntries(
    Object.entries(attrs as Record<string, unknown>).filter(([key]) =>
      allowed.includes(key)
    )
  );
  return Object.keys(kept).length > 0 ? kept : undefined;
}

export function cleanTemplateBody(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(cleanTemplateBody);
  }
  if (!node || typeof node !== "object") {
    return node;
  }
  const { type, attrs, content, marks, ...rest } = node as Record<
    string,
    unknown
  >;
  const out: Record<string, unknown> = { type, ...rest };
  const keptAttrs = pick(attrs, NODE_ATTRS[String(type)]);
  if (keptAttrs) {
    out.attrs = keptAttrs;
  }
  if (Array.isArray(marks)) {
    out.marks = marks.map((mark) => {
      const parts = mark as { type?: unknown; attrs?: unknown } | null;
      const markType = String(parts?.type);
      const markAttrs = pick(parts?.attrs, MARK_ATTRS[markType]);
      return markAttrs
        ? { type: markType, attrs: markAttrs }
        : { type: markType };
    });
  }
  if (content !== undefined) {
    out.content = cleanTemplateBody(content);
  }
  return out;
}

// A description without its pending image and file nodes, at any depth. The
// create modal uploads those after the card exists, so the text sent first
// must not hold their placeholders; an enforced template still reads the rest
// of the text (its sections) when the card is created.
export function withoutUploads(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node
      .filter((child) => !isUploadNode(child))
      .map((child) => withoutUploads(child));
  }
  if (node && typeof node === "object") {
    return Object.fromEntries(
      Object.entries(node as Record<string, unknown>).map(([key, value]) => [
        key,
        key === "content" ? withoutUploads(value) : value,
      ])
    );
  }
  return node;
}

function isUploadNode(node: unknown): boolean {
  const type = (node as { type?: unknown } | null)?.type;
  return type === "noteImage" || type === "noteFile";
}

function parseJson(text: string): unknown {
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// The selected required sections that still have a heading in the body, with
// the heading's own text, in the body's order. The editor offers one checkbox
// per heading, so a pick whose heading was renamed or removed drops out here
// instead of failing the save.
export function usableSections(body: unknown, selected: string[]): string[] {
  const picked = new Set(selected.map(headingKey));
  return headingTexts(body).filter((text) => picked.has(headingKey(text)));
}

// Sorts a template's required field keys into the built-in ones, the custom
// fields that still apply, and the ids of custom fields that do not (deleted,
// archived, or out of scope). A stale one is ignored when a card is created,
// so the editor shows it struck out and leaves it out of the next save.
export function splitRequiredFields(
  keys: string[],
  customFields: { id: string }[]
): { builtIn: BuiltInKey[]; custom: string[]; stale: string[] } {
  const live = new Set(customFields.map((field) => field.id));
  const out: { builtIn: BuiltInKey[]; custom: string[]; stale: string[] } = {
    builtIn: [],
    custom: [],
    stale: [],
  };
  for (const key of keys) {
    if (isBuiltInKey(key)) {
      out.builtIn.push(key);
    } else if (key.startsWith(CUSTOM_FIELD_KEY_PREFIX)) {
      const id = key.slice(CUSTOM_FIELD_KEY_PREFIX.length);
      (live.has(id) ? out.custom : out.stale).push(id);
    }
  }
  return out;
}

// "Steps to reproduce, Priority": what a card of this type must have. Custom
// fields that no longer apply are left out. Null when nothing is required.
export function requiredSummary(
  template: Pick<CardTemplateView, "requiredSections" | "requiredFields">,
  fieldNames: Map<string, string>
): string | null {
  const names = [...template.requiredSections];
  for (const key of template.requiredFields) {
    if (isBuiltInKey(key)) {
      names.push(REQUIRED_FIELD_LABELS[key]);
    } else if (key.startsWith(CUSTOM_FIELD_KEY_PREFIX)) {
      const name = fieldNames.get(key.slice(CUSTOM_FIELD_KEY_PREFIX.length));
      if (name !== undefined) {
        names.push(name);
      }
    }
  }
  return names.length > 0 ? names.join(", ") : null;
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stable);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, inner]) => [key, stable(inner)])
    );
  }
  return value;
}

// One string for everything the editor can change, so "unsaved changes" is a
// string comparison. Key order and the order of the picks do not matter (a
// stored document comes back from the database with its keys in another order).
export function editorSnapshot(input: {
  name: string;
  body: unknown;
  sections: string[];
  fields: string[];
  enforce: boolean;
}): string {
  return JSON.stringify(
    stable({
      name: input.name.trim(),
      body: input.body ?? null,
      sections: [...input.sections].sort(),
      fields: [...input.fields].sort(),
      enforce: input.enforce,
    })
  );
}
