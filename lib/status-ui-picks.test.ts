import { describe, expect, it } from "vitest";
import {
  doneStatusOf,
  landingStatusOf,
  reopenStatusOf,
} from "./status-ui-picks";

const fullWorkflow = [
  { id: "plans", type: "OPEN", role: "backlog", orderIndex: 1000 },
  { id: "todo", type: "OPEN", role: "todo", orderIndex: 2000 },
  { id: "hold", type: "OPEN", role: "on_hold", orderIndex: 3000 },
  { id: "doing", type: "ACTIVE", role: "in_progress", orderIndex: 4000 },
  { id: "done", type: "CLOSED", role: "done", orderIndex: 8000 },
  { id: "cancelled", type: "CLOSED", role: "cancelled", orderIndex: 9000 },
] as const;

describe("landingStatusOf", () => {
  it("lands on the todo role, not the first OPEN status", () => {
    expect(landingStatusOf(fullWorkflow)?.id).toBe("todo");
  });

  it("falls back to the first OPEN status when no status has a role", () => {
    const noRoles = [
      { id: "a", type: "OPEN", orderIndex: 0 },
      { id: "b", type: "OPEN", orderIndex: 1 },
      { id: "c", type: "CLOSED", orderIndex: 2 },
    ] as const;
    expect(landingStatusOf(noRoles)?.id).toBe("a");
  });

  it("reads array order when a status carries no orderIndex", () => {
    const unordered = [
      { id: "late", type: "ACTIVE" },
      { id: "first-open", type: "OPEN" },
      { id: "second-open", type: "OPEN" },
    ] as const;
    expect(landingStatusOf(unordered)?.id).toBe("first-open");
  });

  it("returns the original row, so extra fields survive", () => {
    const rows = [{ id: "x", type: "OPEN", name: "Backlog" }] as const;
    expect(landingStatusOf(rows)?.name).toBe("Backlog");
  });

  it("returns undefined for an empty list", () => {
    expect(landingStatusOf([])).toBeUndefined();
  });
});

describe("doneStatusOf", () => {
  it("completes into the done role, even when Cancelled sorts first", () => {
    const cancelledFirst = [
      { id: "todo", type: "OPEN", role: "todo", orderIndex: 1 },
      { id: "cancelled", type: "CLOSED", role: "cancelled", orderIndex: 2 },
      { id: "done", type: "CLOSED", role: "done", orderIndex: 3 },
    ] as const;
    expect(doneStatusOf(cancelledFirst)?.id).toBe("done");
  });

  it("falls back to the first CLOSED status without roles", () => {
    const noRoles = [
      { id: "open", type: "OPEN", orderIndex: 0 },
      { id: "closed-a", type: "CLOSED", orderIndex: 1 },
      { id: "closed-b", type: "CLOSED", orderIndex: 2 },
    ] as const;
    expect(doneStatusOf(noRoles)?.id).toBe("closed-a");
  });

  it("returns undefined when no status is CLOSED", () => {
    expect(
      doneStatusOf([{ id: "open", type: "OPEN", orderIndex: 0 }])
    ).toBeUndefined();
  });
});

describe("reopenStatusOf", () => {
  it("reopens into Todo, not Plans", () => {
    expect(reopenStatusOf(fullWorkflow)?.id).toBe("todo");
  });

  it("never returns a CLOSED status", () => {
    const closedFirst = [
      { id: "done", type: "CLOSED", orderIndex: 0 },
      { id: "doing", type: "ACTIVE", orderIndex: 1 },
    ] as const;
    expect(reopenStatusOf(closedFirst)?.id).toBe("doing");
  });

  it("returns undefined when every status is CLOSED", () => {
    const allClosed = [{ id: "done", type: "CLOSED", orderIndex: 0 }] as const;
    expect(reopenStatusOf(allClosed)).toBeUndefined();
  });
});
