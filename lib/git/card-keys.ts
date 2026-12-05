// Card keys: `${prefix}-${seqNumber}`, for example KAN-123. Pure and
// client-safe: no db import.

export const CARD_KEY_PREFIX_PATTERN = /^[A-Z]{2,10}$/u;
export const CARD_KEY_PREFIX_ERROR =
  "The card key prefix is 2 to 10 letters A to Z, for example KAN.";

// At most this many distinct keys are read from one event.
export const MAX_CARD_KEYS = 10;

// A GitHub PR body is at most 65 536 characters; anything longer is cut before
// matching so a hostile payload cannot make the scan long.
const MAX_TEXT_LENGTH = 100_000;

// Trims, uppercases and tests the pattern. Null when it is not 2 to 10 letters.
export function normalizeCardKeyPrefix(raw: string): string | null {
  const prefix = raw.trim().toUpperCase();
  return CARD_KEY_PREFIX_PATTERN.test(prefix) ? prefix : null;
}

export function formatCardKey(prefix: string, seqNumber: number): string {
  return `${prefix}-${seqNumber}`;
}

// Neither pattern below has the u flag: with u and i together, U+212A (Kelvin
// sign) would fold to `k` and match a key written with look-alike letters.
function keyPattern(prefix: string): RegExp {
  // biome-ignore lint/style/useUnicodeRegex: ASCII only, see above
  return new RegExp(String.raw`\b${prefix}-(\d{1,9})\b`, "gi");
}

function closingKeyPattern(prefix: string): RegExp {
  // biome-ignore lint/style/useUnicodeRegex: ASCII only, see above
  return new RegExp(
    String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b[\s:]*${prefix}-(\d{1,9})\b`,
    "gi"
  );
}

function matchAll(
  prefix: string,
  texts: string[],
  build: (prefix: string) => RegExp,
  max: number
): number[] {
  // The prefix goes into a regular expression, so only a valid one is used.
  if (!CARD_KEY_PREFIX_PATTERN.test(prefix.toUpperCase())) {
    return [];
  }
  const seen = new Set<number>();
  for (const text of texts) {
    const pattern = build(prefix.toUpperCase());
    for (const match of text.slice(0, MAX_TEXT_LENGTH).matchAll(pattern)) {
      const seq = Number.parseInt(match[1], 10);
      if (seq >= 1) {
        seen.add(seq);
      }
      if (seen.size >= max) {
        return [...seen];
      }
    }
  }
  return [...seen];
}

// Every distinct card number written as a key in the given texts (head branch
// name, PR title, PR body): case-insensitive, `\bKAN-(\d{1,9})\b`, leading zeros
// dropped, key 0 ignored, first-seen order, at most `max` (default 10).
export function extractCardKeys(
  prefix: string,
  texts: string[],
  max: number = MAX_CARD_KEYS
): number[] {
  return matchAll(prefix, texts, keyPattern, max);
}

// Keys that follow a closing keyword (close, closes, closed, fix, fixes, fixed,
// resolve, resolves, resolved), for text where those words mean "done" (the PR
// body). The same shape as extractCardKeys otherwise.
export function extractClosingKeys(prefix: string, text: string): number[] {
  return matchAll(prefix, [text], closingKeyPattern, MAX_CARD_KEYS);
}
