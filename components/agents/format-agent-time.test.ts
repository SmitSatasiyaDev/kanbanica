import { describe, expect, it } from "vitest";
import { formatAgentTime, formatWorkingFor } from "./format-agent-time";

const now = new Date("2026-12-05T12:00:00.000Z");

describe("formatAgentTime", () => {
  it("is relative inside the last 24 hours", () => {
    const t = formatAgentTime("2026-12-05T11:48:00.000Z", now, "UTC");
    expect(t.text).toBe("12 minutes ago");
  });

  it("is a date and time after 24 hours, in the viewer's time zone", () => {
    const utc = formatAgentTime("2026-12-02T23:30:00.000Z", now, "UTC");
    expect(utc.text).toContain("Dec 2");
    const tokyo = formatAgentTime(
      "2026-12-02T23:30:00.000Z",
      now,
      "Asia/Tokyo"
    );
    expect(tokyo.text).toContain("Dec 3");
  });

  it("puts the full date and year in the title", () => {
    const t = formatAgentTime("2026-12-02T23:30:00.000Z", now, "UTC");
    expect(t.title).toContain("2026");
  });
});

describe("formatWorkingFor", () => {
  it("gives a duration with no suffix", () => {
    expect(formatWorkingFor("2026-12-05T11:48:00.000Z", now)).toBe(
      "12 minutes"
    );
    expect(formatWorkingFor("2026-12-05T08:00:00.000Z", now)).toBe(
      "about 4 hours"
    );
  });
});
