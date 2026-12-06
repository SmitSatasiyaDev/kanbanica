/**
 * Escapes the characters LIKE and ILIKE treat as wildcards (`%`, `_`) and the
 * escape character itself (`\`), so user text matches literally. PostgreSQL
 * uses backslash as the default LIKE escape.
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/gu, (ch) => `\\${ch}`);
}

/** A "contains" pattern for LIKE or ILIKE: `%<escaped text>%`. */
export function likeContains(text: string): string {
  return `%${escapeLike(text)}%`;
}
