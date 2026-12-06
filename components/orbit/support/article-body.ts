// The help article editor is one textarea labelled "plain text or JSON". An
// article body is stored as a string or as a JSON value, so the text has to
// go back in the shape the editor showed: JSON that is an object or an array is
// sent as that value, anything else as the string. Without this, saving an edit
// of an object-bodied article would silently turn it into a JSON-string one.
export function parseArticleBody(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "object" && parsed !== null) {
        return parsed;
      }
    } catch {
      // Not JSON: it is plain text that starts with a bracket.
    }
  }
  return text;
}

export function articleBodyToText(body: unknown): string {
  return typeof body === "string" ? body : JSON.stringify(body, null, 2);
}
