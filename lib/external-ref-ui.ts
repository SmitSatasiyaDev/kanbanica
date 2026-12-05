// What the ref editor on the task views says and does with a draft. Pure and
// client-safe, so it is tested apart from the component. The server's own
// error strings stay as they are (MCP output is public); this file maps them
// to the plain text the editor shows.

import {
  EXTERNAL_REF_TAKEN_ERROR,
  normalizeExternalRef,
} from "@/lib/external-ref";

export const REF_INVALID_TEXT =
  "Enter a ref of up to 200 characters, or use Clear.";
export const REF_TAKEN_TEXT =
  "Another task in this list already uses this ref.";

export type RefDraftOutcome =
  | { kind: "unchanged" }
  | { kind: "clear" }
  | { kind: "invalid" }
  | { kind: "save"; ref: string };

/**
 * What saving a draft does. An empty draft is Clear (or nothing, when the
 * task has no ref). A draft that is too long or holds a control character is
 * refused. A draft equal to the saved ref changes nothing.
 */
export function resolveRefDraft(
  draft: string,
  saved: string | null
): RefDraftOutcome {
  if (draft.trim().length === 0) {
    return saved === null ? { kind: "unchanged" } : { kind: "clear" };
  }
  const ref = normalizeExternalRef(draft);
  if (ref === null) {
    return { kind: "invalid" };
  }
  return ref === saved ? { kind: "unchanged" } : { kind: "save", ref };
}

/**
 * The text for an error the server returned while saving a ref. `inline`
 * errors belong under the field; anything else is shown as a toast.
 */
export function refErrorText(apiError: string): {
  text: string;
  inline: boolean;
} {
  if (apiError === EXTERNAL_REF_TAKEN_ERROR || /already uses/iu.test(apiError)) {
    return { text: REF_TAKEN_TEXT, inline: true };
  }
  if (/^externalRef must be/iu.test(apiError)) {
    return { text: REF_INVALID_TEXT, inline: true };
  }
  return { text: apiError, inline: false };
}
