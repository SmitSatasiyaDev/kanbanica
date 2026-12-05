import { describe, expect, it } from "vitest";
import { activityNote, describeEvent } from "@/lib/activity-descriptions";

describe("dependency activity text", () => {
  it("names the task when the title was logged", () => {
    expect(
      describeEvent("dependency_added", { depends_on_task_title: "hyyy" })
    ).toBe('added dependency on "hyyy"');
    expect(
      describeEvent("dependency_removed", { depends_on_task_title: "hyyy" })
    ).toBe('removed dependency on "hyyy"');
  });

  it("never prints 'undefined' for older entries that only stored the id", () => {
    const legacy = { dependsOnTaskId: "t1" };
    expect(describeEvent("dependency_added", legacy)).toBe(
      "added a dependency"
    );
    expect(describeEvent("dependency_removed", legacy)).toBe(
      "removed a dependency"
    );
    expect(describeEvent("dependency_added", {})).not.toContain("undefined");
  });
});

describe("agent activity text", () => {
  it("labels an agent taking a task", () => {
    expect(describeEvent("agent_assignee_added", {})).toBe("took this task");
  });

  it("labels an agent stepping off by itself", () => {
    expect(describeEvent("agent_assignee_removed", {})).toBe(
      "stepped off this task"
    );
    expect(
      describeEvent("agent_assignee_removed", { source: "mcp", agentId: "s1" })
    ).toBe("stepped off this task");
  });

  it("names the agent when a person removed it", () => {
    expect(
      describeEvent("agent_assignee_removed", {
        targetAgentId: "a1",
        agent_name: "Release bot",
      })
    ).toBe("removed Release bot from this task");
  });

  it("never prints 'undefined' when the removed agent's name is missing", () => {
    const text = describeEvent("agent_assignee_removed", {
      targetAgentId: "a1",
    });
    expect(text).toBe("removed an agent from this task");
    expect(text).not.toContain("undefined");
  });

  it("labels work as past events", () => {
    expect(describeEvent("agent_work_started", { note: "Fixing tests" })).toBe(
      "started working on this"
    );
    expect(describeEvent("agent_work_stopped", { reason: "stopped" })).toBe(
      "stopped working on this"
    );
    expect(describeEvent("agent_work_stopped", {})).toBe(
      "stopped working on this"
    );
    expect(describeEvent("agent_work_stopped", { reason: "completed" })).toBe(
      "finished working on this"
    );
  });
});

describe("activityNote", () => {
  it("returns the note on a work claim and on logged time", () => {
    expect(activityNote("agent_work_started", { note: "Fixing tests" })).toBe(
      "Fixing tests"
    );
    expect(activityNote("time_logged", { note: "Pairing" })).toBe("Pairing");
  });

  it("is null when there is no note, a blank one, or another event", () => {
    expect(activityNote("agent_work_started", {})).toBeNull();
    expect(activityNote("agent_work_started", { note: null })).toBeNull();
    expect(activityNote("agent_work_started", { note: "  " })).toBeNull();
    expect(activityNote("agent_work_started", null)).toBeNull();
    expect(activityNote("agent_work_stopped", { note: "x" })).toBeNull();
  });
});
