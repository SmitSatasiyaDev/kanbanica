import type { Actor } from "@/lib/services/actor";
import type { TaskType } from "@/lib/task-types";

export const EPIC_NOT_FOUND_ERROR = "Epic not found";
export const EPIC_NOT_EPIC_ERROR =
  "That task is not an epic. Set its type to epic first.";
export const EPIC_SUBTASK_MEMBER_ERROR =
  "A subtask can't belong to an epic. Put its parent task in the epic.";
export const EPIC_IN_EPIC_ERROR = "An epic can't belong to an epic.";
export const EPIC_ARCHIVED_ERROR = "That epic is archived. Unarchive it first.";
export const EPIC_HAS_TASKS_ERROR =
  "Remove its tasks from the epic first, or keep the type epic.";

// Checks the epic a new card is meant to join. Called by createTask only, after
// the other create checks and before anything is written.
//
// Placeholder: a create without an epic passes with no query, and any epic id
// is refused as not found until the real check replaces this body.
export async function checkEpicForCreate(
  _actor: Actor,
  input: {
    workspaceId: string;
    epicId: string | null;
    isSubtask: boolean;
    type: TaskType;
  }
): Promise<{ ok: true } | { error: string }> {
  if (input.epicId === null) {
    return { ok: true };
  }
  return { error: EPIC_NOT_FOUND_ERROR };
}
