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

describe("description activity text", () => {
  it("says 'added to the description' for an append", () => {
    expect(describeEvent("description_updated", { edit: "append" })).toBe(
      "added to the description"
    );
  });

  it("names the section that was replaced or appended to", () => {
    expect(
      describeEvent("description_updated", {
        edit: "section",
        heading: "Test plan",
        outcome: "replaced",
      })
    ).toBe('updated the "Test plan" section of the description');
    expect(
      describeEvent("description_updated", {
        edit: "section",
        heading: "Test plan",
        outcome: "appended",
      })
    ).toBe('updated the "Test plan" section of the description');
  });

  it("says a section was added when it was created", () => {
    expect(
      describeEvent("description_updated", {
        edit: "section",
        heading: "Risks",
        outcome: "created",
      })
    ).toBe('added a "Risks" section to the description');
  });

  it("says 'updated the description' for meta without edit", () => {
    expect(describeEvent("description_updated", {})).toBe(
      "updated the description"
    );
    expect(describeEvent("description_updated", { source: "mcp" })).toBe(
      "updated the description"
    );
  });

  it("never prints 'undefined' when a section edit lost its heading", () => {
    const text = describeEvent("description_updated", { edit: "section" });
    expect(text).toBe("updated the description");
    expect(text).not.toContain("undefined");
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

describe("card type, ref and link activity text", () => {
  it("names both types when the type changes", () => {
    expect(describeEvent("type_changed", { from: "bug", to: "feature" })).toBe(
      "changed the type from Bug to Feature"
    );
  });

  it("falls back to the raw value for a type it does not know", () => {
    expect(describeEvent("type_changed", { from: "old", to: "task" })).toBe(
      "changed the type from old to Task"
    );
    expect(describeEvent("type_changed", {})).not.toContain("undefined");
  });

  it("describes setting, changing and clearing the ref", () => {
    expect(
      describeEvent("external_ref_changed", { from: null, to: "plan.md#T3" })
    ).toBe("set the ref to plan.md#T3");
    expect(describeEvent("external_ref_changed", { from: "A", to: "B" })).toBe(
      "changed the ref from A to B"
    );
    expect(describeEvent("external_ref_changed", { from: "A", to: null })).toBe(
      "cleared the ref"
    );
    expect(describeEvent("external_ref_changed", {})).not.toContain(
      "undefined"
    );
  });

  it("describes a ref cleared by a restore", () => {
    expect(
      describeEvent("external_ref_cleared_on_restore", { ref: "plan.md#T3" })
    ).toBe("cleared the ref plan.md#T3 when restoring (another task uses it)");
  });

  it("describes adding a task link by kind", () => {
    const target = {
      targetTaskId: "t2",
      target_title: "Fix login",
      target_number: 12,
    };
    expect(describeEvent("link_added", { kind: "relates_to", ...target })).toBe(
      "linked #12 Fix login (relates to)"
    );
    expect(
      describeEvent("link_added", { kind: "duplicate_of", ...target })
    ).toBe("marked this as a duplicate of #12 Fix login");
  });

  it("describes removing a task link", () => {
    expect(
      describeEvent("link_removed", {
        kind: "relates_to",
        targetTaskId: "t2",
        target_title: "Fix login",
        target_number: 12,
      })
    ).toBe("removed the link to #12 Fix login");
  });

  it("never prints 'undefined' when the target's number or title was not logged", () => {
    for (const eventType of ["link_added", "link_removed"]) {
      for (const kind of ["relates_to", "duplicate_of"]) {
        expect(describeEvent(eventType, { kind })).not.toContain("undefined");
        expect(
          describeEvent(eventType, { kind, target_title: "Fix login" })
        ).toContain("Fix login");
      }
    }
  });

  it("describes external links by kind and label", () => {
    expect(
      describeEvent("external_link_added", {
        kind: "pull_request",
        url: "https://github.com/owner/repo/pull/7",
        label: "owner/repo#7",
      })
    ).toBe("added a pull request owner/repo#7");
    expect(
      describeEvent("external_link_added", {
        kind: "branch",
        url: "https://github.com/o/r/tree/x",
        label: "o/r:x",
      })
    ).toBe("added a branch o/r:x");
    expect(
      describeEvent("external_link_added", {
        kind: "url",
        url: "https://example.com/a",
        label: "example.com/a",
      })
    ).toBe("added a link example.com/a");
    expect(
      describeEvent("external_link_updated", {
        kind: "pull_request",
        label: "owner/repo#7",
      })
    ).toBe("updated the link owner/repo#7");
    expect(
      describeEvent("external_link_removed", {
        kind: "pull_request",
        label: "owner/repo#7",
      })
    ).toBe("removed the link owner/repo#7");
  });

  it("falls back to the url, then to a plain phrase, when the label is missing", () => {
    expect(
      describeEvent("external_link_removed", { url: "https://example.com/a" })
    ).toBe("removed the link https://example.com/a");
    expect(describeEvent("external_link_removed", {})).toBe("removed a link");
    expect(describeEvent("external_link_added", {})).not.toContain("undefined");
  });
});

describe("epic and duplicate activity text", () => {
  it("describes adding a task to an epic", () => {
    expect(
      describeEvent("epic_changed", {
        from: null,
        to: "e12",
        to_title: "Checkout",
        to_number: 12,
      })
    ).toBe("added this to epic #12 Checkout");
  });

  it("describes moving a task between epics", () => {
    expect(
      describeEvent("epic_changed", {
        from: "e3",
        to: "e12",
        from_title: "Signup",
        from_number: 3,
        to_title: "Checkout",
        to_number: 12,
      })
    ).toBe("moved this from epic #3 Signup to #12 Checkout");
  });

  it("describes removing a task from an epic", () => {
    expect(
      describeEvent("epic_changed", {
        from: "e12",
        to: null,
        from_title: "Checkout",
        from_number: 12,
      })
    ).toBe("removed this from epic #12 Checkout");
  });

  it("never prints 'undefined' when an epic's number or title was not logged", () => {
    expect(describeEvent("epic_changed", { from: null, to: "e1" })).not.toContain(
      "undefined"
    );
    expect(describeEvent("epic_changed", {})).not.toContain("undefined");
  });

  it("describes marking a duplicate", () => {
    expect(
      describeEvent("marked_duplicate", {
        duplicateOfTaskId: "t2",
        target_title: "Fix login",
        target_number: 12,
      })
    ).toBe("marked this as a duplicate of #12 Fix login and cancelled it");
    expect(describeEvent("marked_duplicate", {})).not.toContain("undefined");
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
