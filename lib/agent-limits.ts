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
