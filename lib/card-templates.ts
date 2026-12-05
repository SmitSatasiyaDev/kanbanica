// Card template types and fixed text. Pure and client-safe: no database import.
// The web shows `TemplateMissing[]` to the person who tried to create a card;
// MCP returns it as data.

export const TEMPLATE_REQUIREMENTS_CODE = "TEMPLATE_REQUIREMENTS";
export const TEMPLATE_REQUIREMENTS_ERROR =
  "This card type's template needs more: see missing.";

// One thing a card is missing for its type's template. A `section` is a
// heading the description must hold with its own text; a `field` is one of the
// built-in fields; a `customField` is named by id and by its display name.
export type TemplateMissing =
  | { kind: "section"; name: string }
  | { kind: "field"; name: "priority" | "dueDate" | "assignee" | "tags" }
  | { kind: "customField"; id: string; name: string };
