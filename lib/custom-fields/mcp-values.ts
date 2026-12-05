import type { CustomFieldConfig } from "@/db/schema";
import type { CustomFieldLike } from "@/lib/custom-fields/validation";

// Pure and client-safe: no database import. Turns what an MCP caller wrote into
// the value shape `validateCustomFieldValue` takes (option ids, an ISO date, a
// user id). The validator still runs on the result, so it stays the one place
// that knows what a stored value looks like.

export const TEXT_MAX = 5000;

// The validator messages (lib/custom-fields/validation.ts) that are safe to show
// an MCP caller. They are fixed strings with at most a number from the field's
// own min or max in them. Any other validator message gets the generic error.
export const FIELD_VALUE_MESSAGE_PATTERN =
  /^(Value must be (text|a number|true or false|a single option id|a list of option ids|a valid date|a user id|at least -?\d+(\.\d+)?|at most -?\d+(\.\d+)?)|Not a valid option for this field|User is not an active workspace member)$/;

// The messages written for the model. The MCP server lists them as safe errors.
export const OPTION_NOT_FOUND_ERROR =
  "Option not found. Use list_custom_fields to see the options.";
export const OPTION_AMBIGUOUS_ERROR =
  "Two options have that label. Pass the option id.";
export const DATE_ERROR = "DATE values are written as YYYY-MM-DD.";
export const TEXT_LENGTH_ERROR = `TEXT values are at most ${TEXT_MAX} characters.`;
export const PERSON_ERROR =
  "PERSON values are a userId from list_members, or me.";

type Coerced = { value: unknown } | { error: string };

type Options = NonNullable<CustomFieldConfig["options"]>;

// An option id matches first, then a label (trimmed, case-insensitive). A label
// that two options share is refused rather than guessed.
function resolveOption(
  options: Options,
  raw: string
): { id: string } | { error: string } {
  const byId = options.find((option) => option.id === raw);
  if (byId) {
    return { id: byId.id };
  }
  const wanted = raw.trim().toLowerCase();
  const byLabel = options.filter(
    (option) => option.label.trim().toLowerCase() === wanted
  );
  if (byLabel.length === 0) {
    return { error: OPTION_NOT_FOUND_ERROR };
  }
  if (byLabel.length > 1) {
    return { error: OPTION_AMBIGUOUS_ERROR };
  }
  return { id: byLabel[0].id };
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

// `YYYY-MM-DD` for a day that exists on the calendar. The result is midnight
// UTC, the same text the validator stores for it.
function coerceDay(raw: unknown): Coerced {
  if (typeof raw !== "string" || !DAY_PATTERN.test(raw)) {
    return { error: DATE_ERROR };
  }
  const iso = `${raw}T00:00:00.000Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== iso) {
    return { error: DATE_ERROR };
  }
  return { value: iso };
}

export function coerceMcpValue(
  field: { type: CustomFieldLike["type"]; config: CustomFieldConfig },
  raw: unknown,
  me: string
): Coerced {
  switch (field.type) {
    case "TEXT": {
      if (typeof raw !== "string") {
        return { error: "Value must be text" };
      }
      if (raw.length > TEXT_MAX) {
        return { error: TEXT_LENGTH_ERROR };
      }
      return { value: raw };
    }

    case "NUMBER": {
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        return { error: "Value must be a number" };
      }
      return { value: raw };
    }

    case "CHECKBOX": {
      if (typeof raw !== "boolean") {
        return { error: "Value must be true or false" };
      }
      return { value: raw };
    }

    case "SINGLE_SELECT": {
      if (typeof raw !== "string") {
        return { error: "Value must be a single option id" };
      }
      const found = resolveOption(field.config.options ?? [], raw);
      return "error" in found ? found : { value: found.id };
    }

    case "MULTI_SELECT": {
      if (!Array.isArray(raw) || !raw.every((v) => typeof v === "string")) {
        return { error: "Value must be a list of option ids" };
      }
      const options = field.config.options ?? [];
      const ids = new Set<string>();
      for (const entry of raw as string[]) {
        const found = resolveOption(options, entry);
        if ("error" in found) {
          return found;
        }
        ids.add(found.id);
      }
      return { value: [...ids] };
    }

    case "DATE":
      return coerceDay(raw);

    case "PERSON": {
      if (typeof raw !== "string" || raw.trim() === "") {
        return { error: PERSON_ERROR };
      }
      const text = raw.trim();
      return { value: text.toLowerCase() === "me" ? me : text };
    }

    default:
      return { error: "Unsupported field type" };
  }
}
