// A task's external ref: the caller's own stable key, unique per list among
// tasks not in the Trash. Pure and client-safe: no database import.
export const EXTERNAL_REF_MAX_LENGTH = 200;

export const EXTERNAL_REF_INVALID_ERROR =
  "externalRef must be 1 to 200 characters, with no line breaks or control characters.";
export const EXTERNAL_REF_TAKEN_ERROR =
  "Another task in this list already uses that external ref.";
export const EXTERNAL_REF_NEEDS_LIST_ERROR =
  "externalRef needs a task that is in a list.";

// The ref trimmed, or null when it is empty after trimming, longer than 200
// characters (counted as code points, as Postgres counts them) or holds a
// character below U+0020 or U+007F. The case is kept: refs match exactly.
export function normalizeExternalRef(raw: string): string | null {
  const ref = raw.trim();
  if (ref.length === 0) {
    return null;
  }
  let length = 0;
  for (const char of ref) {
    length += 1;
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      return null;
    }
  }
  return length > EXTERNAL_REF_MAX_LENGTH ? null : ref;
}
