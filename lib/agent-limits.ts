// Pure, client-safe limits for agent sessions and agent work. No db imports.

// Sessions.
export const SESSION_IDLE_END_MS = 28_800_000; // 8 h without use ends a session
export const SESSION_PURGE_AFTER_MS = 86_400_000; // 24 h, for sessions that never wrote
export const SESSION_TOUCH_THROTTLE_MS = 60_000;
export const SESSIONS_PER_USER_PER_HOUR = 300;
export const SESSION_NAME_MAX_LENGTH = 60;
export const SESSION_LABEL_MAX_LENGTH = 200;

// Working now.
export const WORK_LIVE_MS = 1_800_000; // 30 min
export const WORK_TOUCH_THROTTLE_MS = 60_000;
export const MAX_WORKING_PER_AGENT = 10;
export const WORK_NOTE_MAX_LENGTH = 280;

// Agents page.
export const AGENTS_DONE_WINDOW_DAYS = 7;
export const AGENTS_OVERVIEW_CAP = 200;
export const AGENTS_DONE_CAP = 100;

// Sweep job.
export const SESSION_SWEEP_BATCH = 5000;
export const SESSION_SWEEP_MAX_BATCHES = 20;
export const SESSION_SWEEP_CRON = "*/15 * * * *";

// Messages (exact copy, shown to the model and in the docs).
export const SESSION_UNAVAILABLE_ERROR =
  "This connection has no agent session. Use an MCP client that keeps its session (Claude Code does), or an agent token.";
export const SESSION_NAME_ERROR = "Names are 1 to 60 characters.";
export const SESSION_LABEL_ERROR = "Keep the label under 200 characters.";
// Shown when a verified connection id was sent but its session could not be
// looked up or created: write tools are refused rather than run unattributed.
export const SESSION_ATTACH_ERROR =
  "Could not attach this connection's agent session. Try again.";

// Control characters and the marks that reorder or hide text (bidi overrides,
// embeddings, isolates, direction marks, the Arabic letter mark, and the
// zero-width space, word joiner and byte order mark). U+200D, the zero-width
// joiner, stays: emoji sequences need it.
const HIDDEN_CODE_POINTS = [
  0x06_1c, // Arabic letter mark
  0x20_0b, // zero-width space
  0x20_0e, // left-to-right mark
  0x20_0f, // right-to-left mark
  0x20_2a, // left-to-right embedding
  0x20_2b, // right-to-left embedding
  0x20_2c, // pop directional formatting
  0x20_2d, // left-to-right override
  0x20_2e, // right-to-left override
  0x20_60, // word joiner
  0x20_66, // left-to-right isolate
  0x20_67, // right-to-left isolate
  0x20_68, // first strong isolate
  0x20_69, // pop directional isolate
  0xfe_ff, // byte order mark
];
const HIDDEN = new RegExp(
  `[${HIDDEN_CODE_POINTS.map((c) => String.fromCodePoint(c)).join("")}]`,
  "gu"
);
const CONTROL = /\p{Cc}/gu;

/**
 * Cleans text an agent supplies and other people then read next to its work
 * (session names and labels, work notes): no control, bidi or zero-width
 * characters, whitespace (tabs and newlines included) collapsed to single
 * spaces, trimmed.
 */
export function cleanText(value: string): string {
  // Hidden marks go first: the byte order mark counts as whitespace to `\s`, so
  // collapsing first would turn it into a visible space.
  return value
    .replace(HIDDEN, "")
    .replace(/\s+/gu, " ")
    .replace(CONTROL, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * True while an agent's claim on a task counts as "working now": the claim is
 * set and it was seen within WORK_LIVE_MS (inclusive). Callers also check that
 * the session has not ended and the task is open.
 */
export function isWorkLive(
  lastSeenAt: Date | null,
  workingSince: Date | null,
  now: Date
): boolean {
  if (!(workingSince && lastSeenAt)) {
    return false;
  }
  return now.getTime() - lastSeenAt.getTime() <= WORK_LIVE_MS;
}

/** True when a session has been idle longer than SESSION_IDLE_END_MS. */
export function isSessionIdle(lastSeenAt: Date | null, now: Date): boolean {
  if (!lastSeenAt) {
    return false;
  }
  return now.getTime() - lastSeenAt.getTime() > SESSION_IDLE_END_MS;
}
