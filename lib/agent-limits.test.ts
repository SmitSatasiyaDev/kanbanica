import { describe, expect, it } from "vitest";
import {
  AGENTS_DONE_CAP,
  AGENTS_DONE_WINDOW_DAYS,
  AGENTS_OVERVIEW_CAP,
  isSessionIdle,
  isWorkLive,
  MAX_WORKING_PER_AGENT,
  SESSION_IDLE_END_MS,
  SESSION_LABEL_MAX_LENGTH,
  SESSION_NAME_MAX_LENGTH,
  SESSION_PURGE_AFTER_MS,
  SESSION_SWEEP_BATCH,
  SESSION_SWEEP_CRON,
  SESSION_SWEEP_MAX_BATCHES,
  SESSION_TOUCH_THROTTLE_MS,
  SESSIONS_PER_USER_PER_HOUR,
  WORK_LIVE_MS,
  WORK_NOTE_MAX_LENGTH,
  WORK_TOUCH_THROTTLE_MS,
} from "./agent-limits";

const now = new Date("2026-12-05T12:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

describe("constants", () => {
  it("match the plan", () => {
    expect({
      SESSION_IDLE_END_MS,
      SESSION_PURGE_AFTER_MS,
      SESSION_TOUCH_THROTTLE_MS,
      SESSIONS_PER_USER_PER_HOUR,
      SESSION_NAME_MAX_LENGTH,
      SESSION_LABEL_MAX_LENGTH,
      WORK_LIVE_MS,
      WORK_TOUCH_THROTTLE_MS,
      MAX_WORKING_PER_AGENT,
      WORK_NOTE_MAX_LENGTH,
      AGENTS_DONE_WINDOW_DAYS,
      AGENTS_OVERVIEW_CAP,
      AGENTS_DONE_CAP,
      SESSION_SWEEP_BATCH,
      SESSION_SWEEP_MAX_BATCHES,
      SESSION_SWEEP_CRON,
    }).toEqual({
      SESSION_IDLE_END_MS: 28_800_000,
      SESSION_PURGE_AFTER_MS: 86_400_000,
      SESSION_TOUCH_THROTTLE_MS: 60_000,
      SESSIONS_PER_USER_PER_HOUR: 300,
      SESSION_NAME_MAX_LENGTH: 60,
      SESSION_LABEL_MAX_LENGTH: 200,
      WORK_LIVE_MS: 1_800_000,
      WORK_TOUCH_THROTTLE_MS: 60_000,
      MAX_WORKING_PER_AGENT: 10,
      WORK_NOTE_MAX_LENGTH: 280,
      AGENTS_DONE_WINDOW_DAYS: 7,
      AGENTS_OVERVIEW_CAP: 200,
      AGENTS_DONE_CAP: 100,
      SESSION_SWEEP_BATCH: 5000,
      SESSION_SWEEP_MAX_BATCHES: 20,
      SESSION_SWEEP_CRON: "*/15 * * * *",
    });
  });
});

describe("isWorkLive", () => {
  const since = ago(3_600_000);

  it("is true at exactly 30 minutes", () => {
    expect(isWorkLive(ago(30 * 60_000), since, now)).toBe(true);
  });

  it("is false at 30 minutes plus 1 ms", () => {
    expect(isWorkLive(ago(30 * 60_000 + 1), since, now)).toBe(false);
  });

  it("is false when workingSince is null", () => {
    expect(isWorkLive(ago(1000), null, now)).toBe(false);
  });

  it("is false when lastSeenAt is null", () => {
    expect(isWorkLive(null, since, now)).toBe(false);
  });
});

describe("isSessionIdle", () => {
  it("is false at exactly 8 hours", () => {
    expect(isSessionIdle(ago(8 * 3_600_000), now)).toBe(false);
  });

  it("is true at 8 hours plus 1 ms", () => {
    expect(isSessionIdle(ago(8 * 3_600_000 + 1), now)).toBe(true);
  });

  it("is false when the session was never seen", () => {
    expect(isSessionIdle(null, now)).toBe(false);
  });
});
