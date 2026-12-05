import { createId } from "@paralleldrive/cuid2";
import { activityLog } from "@/db/schema";
import { db } from "@/lib/db";

export type ActivityEventType =
  | "task_created"
  | "task_duplicated"
  | "title_changed"
  | "status_changed"
  | "priority_changed"
  | "description_updated"
  | "assignee_added"
  | "assignee_removed"
  | "agent_assignee_added"
  | "agent_assignee_removed"
  | "agent_work_started"
  | "agent_work_stopped"
  | "watcher_added"
  | "watcher_removed"
  | "due_date_set"
  | "due_date_changed"
  | "due_date_removed"
  | "tag_added"
  | "tag_removed"
  | "checklist_created"
  | "checklist_deleted"
  | "checklist_item_checked"
  | "checklist_item_unchecked"
  | "dependency_added"
  | "dependency_removed"
  | "attachment_uploaded"
  | "attachment_deleted"
  | "task_moved"
  | "task_archived"
  | "task_unarchived"
  | "task_deleted"
  | "task_restored"
  | "time_logged"
  | "timer_started"
  | "timer_stopped"
  | "comment_added"
  | "comment_edited"
  | "comment_deleted"
  | "comment_resolved"
  | "comment_unresolved"
  | "subtask_created"
  | "subtask_deleted"
  | "subtask_completed"
  | "sprint_assigned"
  | "sprint_unassigned"
  | "story_points_set"
  | "checklist_item_added"
  | "checklist_item_deleted"
  | "checklist_renamed"
  | "custom_field_value_set"
  | "custom_field_value_cleared"
  | "type_changed"
  | "external_ref_changed"
  | "external_ref_cleared_on_restore"
  | "link_added"
  | "link_removed"
  | "external_link_added"
  | "external_link_updated"
  | "external_link_removed"
  | "epic_changed"
  | "marked_duplicate";

export type ActivityMeta = Record<string, unknown>;

// An agent actor's id travels in meta (see withActorSource in
// lib/services/actor.ts) and is stored in the activity_log.agent_id column, not
// in the meta JSON.
export const AGENT_META_KEY = "agentId";

// Moves a non-empty string meta.agentId into its own column value. Anything
// else (no key, non-string or empty value) passes through untouched, so rows
// from web and personal token actors are stored exactly as before.
function splitAgentId(meta: ActivityMeta): {
  meta: ActivityMeta;
  agentId?: string;
} {
  const value = meta[AGENT_META_KEY];
  if (typeof value !== "string" || value === "") {
    return { meta };
  }
  const { [AGENT_META_KEY]: _lifted, ...rest } = meta;
  return { meta: rest, agentId: value };
}

export async function writeActivityLog(
  taskId: string,
  userId: string,
  eventType: ActivityEventType,
  meta: ActivityMeta = {}
): Promise<void> {
  try {
    const split = splitAgentId(meta);
    await db.insert(activityLog).values({
      id: createId(),
      taskId,
      userId,
      eventType,
      meta: split.meta,
      ...(split.agentId ? { agentId: split.agentId } : {}),
    });
  } catch {
    // Activity logging is fire-and-forget — never block the main action
  }
}

// Batch variant of writeActivityLog — one insert for N entries instead of N
// round trips. Used by the CSV importer (lib/import-export/bulk-import-tasks.ts)
// to log one `task_created` entry per created task without looping the
// single-row insert above. Same fire-and-forget contract: never throws.
export async function writeActivityLogBulk(
  entries: {
    taskId: string;
    userId: string;
    eventType: ActivityEventType;
    meta?: ActivityMeta;
  }[]
): Promise<void> {
  if (entries.length === 0) {
    return;
  }
  try {
    await db.insert(activityLog).values(
      entries.map((e) => {
        const split = splitAgentId(e.meta ?? {});
        return {
          id: createId(),
          taskId: e.taskId,
          userId: e.userId,
          eventType: e.eventType,
          meta: split.meta,
          ...(split.agentId ? { agentId: split.agentId } : {}),
        };
      })
    );
  } catch {
    // Activity logging is fire-and-forget — never block the main action
  }
}
