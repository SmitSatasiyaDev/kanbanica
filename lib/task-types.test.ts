import { describe, expect, it } from "vitest";
import {
  DEFAULT_TASK_TYPE,
  EPIC_SUBTASK_ERROR,
  INVALID_TYPE_ERROR,
  isTaskType,
  TASK_TYPE_LABELS,
  TASK_TYPES,
} from "@/lib/task-types";

describe("task types", () => {
  it("lists the six types in order, lowercase, with task as the default", () => {
    expect([...TASK_TYPES]).toEqual([
      "task",
      "feature",
      "bug",
      "chore",
      "spike",
      "epic",
    ]);
    expect(DEFAULT_TASK_TYPE).toBe("task");
  });

  it("isTaskType accepts the lowercase values only", () => {
    expect(isTaskType("bug")).toBe(true);
    expect(isTaskType("Bug")).toBe(false);
    expect(isTaskType("")).toBe(false);
    expect(isTaskType(undefined)).toBe(false);
    expect(isTaskType(null)).toBe(false);
    expect(isTaskType(3)).toBe(false);
  });

  it("labels every type", () => {
    expect(TASK_TYPE_LABELS).toEqual({
      task: "Task",
      feature: "Feature",
      bug: "Bug",
      chore: "Chore",
      spike: "Spike",
      epic: "Epic",
    });
  });

  it("carries the exact error copy", () => {
    expect(EPIC_SUBTASK_ERROR).toBe("A subtask can't be an epic.");
    expect(INVALID_TYPE_ERROR).toBe("Unknown task type.");
  });
});
