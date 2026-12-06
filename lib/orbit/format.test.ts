import { describe, expect, it } from "vitest";
import { formatCount, formatDay, formatInstant, shortId } from "./format";

// Newer ICU puts a narrow no-break space before AM and PM.
const plain = (text: string) => text.replaceAll("\u202f", " ");

describe("formatInstant", () => {
  it("shows the instant in the given time zone", () => {
    const at = new Date("2026-12-06T23:30:00Z");
    expect(plain(formatInstant(at, "UTC"))).toBe("Dec 6, 2026, 11:30 PM UTC");
    expect(plain(formatInstant(at, "Asia/Kolkata"))).toBe(
      "Dec 7, 2026, 5:00 AM GMT+5:30"
    );
  });

  it("accepts an ISO string, as a JSON response carries it", () => {
    expect(plain(formatInstant("2026-12-06T09:05:00.000Z", "UTC"))).toBe(
      "Dec 6, 2026, 9:05 AM UTC"
    );
  });
});

describe("formatDay", () => {
  it("writes the month as a word and never shifts the day", () => {
    expect(formatDay("2026-12-06")).toBe("Dec 6, 2026");
    expect(formatDay("2026-01-01")).toBe("Jan 1, 2026");
  });

  it("accepts a Date that the driver parsed at UTC midnight", () => {
    expect(formatDay(new Date("2026-12-06T00:00:00Z"))).toBe("Dec 6, 2026");
  });
});

describe("shortId", () => {
  it("cuts a long id in the middle", () => {
    expect(shortId("abcdef0123456789xyz")).toBe("abcdef…9xyz");
  });

  it("leaves a short id alone", () => {
    expect(shortId("abc123")).toBe("abc123");
  });
});

describe("formatCount", () => {
  it("groups thousands", () => {
    expect(formatCount(1_204_331)).toBe("1,204,331");
    expect(formatCount(0)).toBe("0");
  });
});
