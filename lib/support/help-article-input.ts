export const HELP_ARTICLE_LIMITS = {
  title: 200,
  slug: 100,
  category: 100,
  body: 100_000,
} as const;

export type HelpArticleFields = {
  title?: string;
  slug?: string;
  category?: string;
  body?: unknown;
  isPublished?: boolean;
};

export type HelpArticleInputResult =
  | { ok: true; value: HelpArticleFields }
  | { ok: false; error: string };

type FieldResult<T> = { ok: true; value: T } | { ok: false; error: string };

function text(raw: unknown, label: string, max: number): FieldResult<string> {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: `${label} is required` };
  }
  const value = raw.trim();
  if (value.length > max) {
    return { ok: false, error: `${label} must be at most ${max} characters` };
  }
  return { ok: true, value };
}

function bodyField(raw: unknown): FieldResult<unknown> {
  const isText = typeof raw === "string";
  const isJson = typeof raw === "object" && raw !== null;
  if (!(isText || isJson) || (isText && !raw.trim())) {
    return { ok: false, error: "Body is required" };
  }
  const size = isText ? raw.length : JSON.stringify(raw).length;
  if (size > HELP_ARTICLE_LIMITS.body) {
    return {
      ok: false,
      error: `Body must be at most ${HELP_ARTICLE_LIMITS.body} characters`,
    };
  }
  return { ok: true, value: raw };
}

/**
 * The one rule set for a help article, shared by the create route (POST) and
 * the edit route (PATCH). `create` requires title, category and body; a blank
 * or missing slug is "absent" (the service makes one). `update` takes any
 * subset, and every key that is present must pass the same checks. Unknown
 * keys are dropped.
 */
export function validateHelpArticleInput(
  input: Record<string, unknown>,
  mode: "create" | "update"
): HelpArticleInputResult {
  const value: HelpArticleFields = {};
  const has = (key: string) => key in input && input[key] !== undefined;

  if (mode === "create" || has("title")) {
    const r = text(input.title, "Title", HELP_ARTICLE_LIMITS.title);
    if (!r.ok) {
      return r;
    }
    value.title = r.value;
  }

  if (mode === "create" || has("category")) {
    const r = text(input.category, "Category", HELP_ARTICLE_LIMITS.category);
    if (!r.ok) {
      return r;
    }
    value.category = r.value;
  }

  if (has("slug")) {
    const raw = input.slug;
    if (typeof raw !== "string") {
      return { ok: false, error: "Slug must be text" };
    }
    if (raw.trim() || mode === "update") {
      const r = text(raw, "Slug", HELP_ARTICLE_LIMITS.slug);
      if (!r.ok) {
        return {
          ok: false,
          error: r.error.replace("is required", "can't be empty"),
        };
      }
      value.slug = r.value;
    }
  }

  if (mode === "create" || has("body")) {
    const r = bodyField(input.body);
    if (!r.ok) {
      return r;
    }
    value.body = r.value;
  }

  if (has("isPublished")) {
    if (typeof input.isPublished !== "boolean") {
      return { ok: false, error: "isPublished must be true or false" };
    }
    value.isPublished = input.isPublished;
  }

  if (mode === "update" && Object.keys(value).length === 0) {
    return { ok: false, error: "Nothing to update" };
  }

  return { ok: true, value };
}
