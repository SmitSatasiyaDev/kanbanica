import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatWaitingDate,
  splitWaitingFirst,
  tasksFromSettled,
  waitingSubLine,
} from "@/lib/my-tasks-waiting";

describe("splitWaitingFirst", () => {
  it("waiting tasks come first and leave the rest", () => {
    const waiting = [{ id: "b", since: 1 }];
    const tasks = [{ id: "a" }, { id: "b" }, { id: "c" }];

    const out = splitWaitingFirst(waiting, tasks);

    expect(out.waiting).toEqual([{ id: "b", since: 1 }]);
    expect(out.rest).toEqual([{ id: "a" }, { id: "c" }]);
  });

  it("no waiting tasks leaves the list as is", () => {
    const tasks = [{ id: "a" }, { id: "b" }];

    const out = splitWaitingFirst([], tasks);

    expect(out.waiting).toEqual([]);
    expect(out.rest).toEqual(tasks);
  });

  it("keeps the waiting order and the extra fields of the waiting items", () => {
    const waiting = [
      { id: "z", note: "oldest" },
      { id: "y", note: "newer" },
    ];

    const out = splitWaitingFirst(waiting, [{ id: "y" }]);

    expect(out.waiting.map((w) => w.note)).toEqual(["oldest", "newer"]);
    expect(out.rest).toEqual([]);
  });

  it("keeps a waiting task that is not in the assigned list", () => {
    const out = splitWaitingFirst([{ id: "agent-task" }], [{ id: "a" }]);

    expect(out.waiting).toEqual([{ id: "agent-task" }]);
    expect(out.rest).toEqual([{ id: "a" }]);
  });
});

describe("tasksFromSettled", () => {
  it("returns the tasks of a fulfilled result", () => {
    const out = tasksFromSettled({
      status: "fulfilled",
      value: { tasks: [{ id: "a" }] },
    });

    expect(out).toEqual([{ id: "a" }]);
  });

  it("returns null for an error result so the caller keeps its data", () => {
    const out = tasksFromSettled<{ id: string }>({
      status: "fulfilled",
      value: { error: "Unauthorized" },
    });

    expect(out).toBeNull();
  });

  it("returns null for a rejected call", () => {
    const out = tasksFromSettled<{ id: string }>({
      status: "rejected",
      reason: new Error("network"),
    });

    expect(out).toBeNull();
  });
});

describe("formatWaitingDate", () => {
  it("formats the instant in the given time zone", () => {
    const since = "2026-12-05T23:30:00.000Z";

    expect(formatWaitingDate(since, "UTC")).toBe("Dec 5, 2026, 11:30 PM");
    expect(formatWaitingDate(since, "Asia/Kolkata")).toBe(
      "Dec 6, 2026, 5:00 AM"
    );
  });

  it("reuses one formatter per time zone", () => {
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    const zone = "America/Denver";

    formatWaitingDate("2026-12-05T10:00:00.000Z", zone);
    formatWaitingDate("2026-12-05T11:00:00.000Z", zone);

    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe("waitingSubLine", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T12:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("names the person who moved it and how long ago", () => {
    const line = waitingSubLine({
      since: "2026-12-05T09:00:00.000Z",
      movedBy: { type: "human", id: "u1", name: "Priya" },
    });

    expect(line).toEqual({
      text: "Moved here by Priya · about 3 hours ago",
      lead: "Moved here by Priya",
      tail: "about 3 hours ago",
      byAgent: false,
    });
  });

  it("flags a move made by an agent", () => {
    const line = waitingSubLine({
      since: "2026-12-04T12:00:00.000Z",
      movedBy: { type: "agent", id: "a1", name: "Planner" },
    });

    expect(line).toEqual({
      text: "Moved here by Planner · 1 day ago",
      lead: "Moved here by Planner",
      tail: "1 day ago",
      byAgent: true,
    });
  });

  it("says since when there is no mover", () => {
    const line = waitingSubLine({
      since: "2026-12-05T11:00:00.000Z",
      movedBy: null,
    });

    expect(line).toEqual({
      text: "Waiting since about 1 hour ago",
      lead: "Waiting since about 1 hour ago",
      tail: null,
      byAgent: false,
    });
  });
});
