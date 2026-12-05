// Card types. Pure and client-safe: no database import.
export const TASK_TYPES = [
  "task",
  "feature",
  "bug",
  "chore",
  "spike",
  "epic",
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export const DEFAULT_TASK_TYPE: TaskType = "task";

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  task: "Task",
  feature: "Feature",
  bug: "Bug",
  chore: "Chore",
  spike: "Spike",
  epic: "Epic",
};

export function isTaskType(value: unknown): value is TaskType {
  return TASK_TYPES.some((type) => type === value);
}

export const EPIC_SUBTASK_ERROR = "A subtask can't be an epic.";
export const INVALID_TYPE_ERROR = "Unknown task type.";
