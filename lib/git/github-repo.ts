// Pure and client-safe: no db import.

const PART = /^[A-Za-z0-9_.-]{1,100}$/u;
const URL_PREFIX = "https://github.com/";

// Accepts `owner/name` or `https://github.com/owner/name(.git)` (one trailing
// slash allowed) and returns the lowercase `owner/name`, or null when the input
// is anything else. A part is 1 to 100 characters of letters, digits, `_`, `.`
// and `-`; a part made only of dots is refused, and so is an owner with a dot.
export function normalizeRepoFullName(raw: string): string | null {
  let value = raw.trim();
  if (value.toLowerCase().startsWith(URL_PREFIX)) {
    value = value.slice(URL_PREFIX.length);
  }
  if (value.endsWith("/")) {
    value = value.slice(0, -1);
  }
  if (value.toLowerCase().endsWith(".git")) {
    value = value.slice(0, -4);
  }
  const parts = value.split("/");
  if (parts.length !== 2) {
    return null;
  }
  for (const part of parts) {
    if (!PART.test(part) || /^\.+$/u.test(part)) {
      return null;
    }
  }
  // A GitHub owner has no dot, so "github.com/acme" (a URL pasted without its
  // scheme) is refused instead of read as owner "github.com", repository "acme".
  if (parts[0].includes(".")) {
    return null;
  }
  return value.toLowerCase();
}
