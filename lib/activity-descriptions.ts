import type { DashboardCategory } from "@/lib/dashboard-category";
import { formatDuration } from "@/lib/format-duration";
import { isTaskType, TASK_TYPE_LABELS } from "@/lib/task-types";

/** Older entries stored only the task id (no title) — never print "undefined". */
function dependencyText(
  verb: "added" | "removed",
  meta: Record<string, unknown>
): string {
  const title = meta.depends_on_task_title;
  return typeof title === "string" && title
    ? `${verb} dependency on "${title}"`
    : `${verb} a dependency`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** A type as its label; a value the app does not know is shown as stored. */
function typeText(value: unknown): string {
  if (isTaskType(value)) {
    return TASK_TYPE_LABELS[value];
  }
  return text(value) || "—";
}

/** `#12 Fix login`, or whatever part of it was logged, never "undefined". */
function cardRefText(
  number: unknown,
  title: unknown,
  fallback: string
): string {
  const key =
    typeof number === "number" || (typeof number === "string" && number)
      ? `#${number}`
      : "";
  return [key, text(title)].filter(Boolean).join(" ") || fallback;
}

function linkTargetText(meta: Record<string, unknown>): string {
  return cardRefText(meta.target_number, meta.target_title, "another task");
}

/** The epic a task joined or left, from the `from_*` / `to_*` meta keys. */
function epicText(meta: Record<string, unknown>, side: "from" | "to"): string {
  return cardRefText(meta[`${side}_number`], meta[`${side}_title`], "");
}

const EXTERNAL_LINK_NOUN: Record<string, string> = {
  pull_request: "a pull request",
  branch: "a branch",
  commit: "a commit",
  url: "a link",
};

/** What an external-link event names: its label, else its url, else nothing. */
function externalLinkName(meta: Record<string, unknown>): string {
  return text(meta.label) || text(meta.url);
}

export function describeEvent(
  eventType: string,
  meta: Record<string, unknown>
): string {
  switch (eventType) {
    case "task_created":
      return "created this task";
    case "task_duplicated":
      return meta.from_seq
        ? `duplicated this task from #${meta.from_seq}`
        : "duplicated this task";
    case "title_changed":
      return `renamed to "${meta.to}"`;
    case "status_changed":
      return `changed status from ${meta.from_status_name ?? "—"} → ${meta.to_status_name ?? "—"}`;
    case "priority_changed":
      return `changed priority to ${meta.to}`;
    case "description_updated": {
      if (meta.edit === "append") {
        return "added to the description";
      }
      const heading = text(meta.heading);
      if (meta.edit === "section" && heading) {
        return meta.outcome === "created"
          ? `added a "${heading}" section to the description`
          : `updated the "${heading}" section of the description`;
      }
      return "updated the description";
    }
    case "assignee_added":
      return `assigned ${meta.user_name ?? "someone"}`;
    case "assignee_removed":
      return `unassigned ${meta.user_name ?? "someone"}`;
    case "watcher_added":
      return "started watching";
    case "watcher_removed":
      return "stopped watching";
    case "due_date_set":
      return `set due date to ${meta.date}`;
    case "due_date_changed":
      return `changed due date from ${meta.from} → ${meta.to}`;
    case "due_date_removed":
      return "removed due date";
    case "tag_added":
      return `added tag "${meta.tagName}"`;
    case "tag_removed":
      return `removed tag "${meta.tagName}"`;
    case "checklist_created":
      return `added checklist "${meta.checklist_name}"`;
    case "checklist_deleted":
      return `deleted checklist "${meta.checklist_name}"`;
    case "checklist_item_checked":
      return `checked "${meta.item_title}"`;
    case "checklist_item_unchecked":
      return `unchecked "${meta.item_title}"`;
    case "custom_field_value_set":
      return `set "${meta.fieldName}"`;
    case "custom_field_value_cleared":
      return `cleared "${meta.fieldName}"`;
    case "dependency_added":
      return dependencyText("added", meta);
    case "dependency_removed":
      return dependencyText("removed", meta);
    case "attachment_uploaded":
      return `uploaded "${meta.file_name}"`;
    case "attachment_deleted":
      return `deleted "${meta.file_name}"`;
    case "task_archived":
      return "archived this task";
    case "task_unarchived":
      return "unarchived this task";
    case "task_deleted":
      return "moved this task to Trash";
    case "task_restored":
      return "restored this task from Trash";
    case "task_moved":
      return "moved this task";
    case "time_logged":
      return `logged ${formatDuration(Number(meta.seconds))}`;
    case "timer_started":
      return "started time tracking";
    case "timer_stopped":
      return "stopped time tracking";
    case "comment_added":
      return "left a comment";
    case "subtask_created":
      return `created subtask "${meta.subtask_title}"`;
    case "subtask_completed":
      return `completed subtask "${meta.subtask_title}"`;
    case "sprint_assigned":
      return `added to ${meta.sprint_name}`;
    case "sprint_unassigned":
      return `removed from ${meta.sprint_name}`;
    case "agent_assignee_added":
      return "took this task";
    case "agent_assignee_removed":
      // A person's removal names the agent (and carries its id as
      // `targetAgentId`); an agent taking itself off carries neither.
      return meta.targetAgentId
        ? `removed ${typeof meta.agent_name === "string" && meta.agent_name ? meta.agent_name : "an agent"} from this task`
        : "stepped off this task";
    // Past events only. Work can end without a row (the session ends or goes
    // idle, or the claim lapses), so the feed never infers a live state.
    case "agent_work_started":
      return "started working on this";
    case "agent_work_stopped":
      return meta.reason === "completed"
        ? "finished working on this"
        : "stopped working on this";
    case "type_changed":
      return `changed the type from ${typeText(meta.from)} to ${typeText(meta.to)}`;
    case "external_ref_changed": {
      const from = text(meta.from);
      const to = text(meta.to);
      if (to && from) {
        return `changed the ref from ${from} to ${to}`;
      }
      if (to) {
        return `set the ref to ${to}`;
      }
      return from ? "cleared the ref" : "changed the ref";
    }
    case "external_ref_cleared_on_restore":
      return meta.ref
        ? `cleared the ref ${text(meta.ref)} when restoring (another task uses it)`
        : "cleared the ref when restoring (another task uses it)";
    case "link_added":
      if (meta.kind === "duplicate_of") {
        return `marked this as a duplicate of ${linkTargetText(meta)}`;
      }
      return meta.kind === "relates_to"
        ? `linked ${linkTargetText(meta)} (relates to)`
        : `linked ${linkTargetText(meta)}`;
    case "link_removed":
      return `removed the link to ${linkTargetText(meta)}`;
    case "epic_changed": {
      // `from` / `to` are epic ids, null for none. The title and number are
      // logged next to each so the row reads without a lookup.
      const from = epicText(meta, "from");
      const to = epicText(meta, "to");
      if (meta.from && meta.to) {
        return from && to
          ? `moved this from epic ${from} to ${to}`
          : "moved this to another epic";
      }
      if (meta.to) {
        return to ? `added this to epic ${to}` : "added this to an epic";
      }
      if (meta.from) {
        return from
          ? `removed this from epic ${from}`
          : "removed this from an epic";
      }
      return "changed the epic";
    }
    case "marked_duplicate":
      return `marked this as a duplicate of ${linkTargetText(meta)} and cancelled it`;
    case "external_link_added": {
      const noun =
        EXTERNAL_LINK_NOUN[text(meta.kind)] ?? EXTERNAL_LINK_NOUN.url;
      const name = externalLinkName(meta);
      return name ? `added ${noun} ${name}` : `added ${noun}`;
    }
    case "external_link_updated": {
      const name = externalLinkName(meta);
      return name ? `updated the link ${name}` : "updated a link";
    }
    case "external_link_removed": {
      const name = externalLinkName(meta);
      return name ? `removed the link ${name}` : "removed a link";
    }
    default:
      return eventType.replace(/_/g, " ");
  }
}

/**
 * The free-text note an event carries, shown in quotes under its row: the
 * note on a logged time entry or on a work claim. Null when there is none.
 */
export function activityNote(
  eventType: string,
  meta: Record<string, unknown> | null | undefined
): string | null {
  if (eventType !== "time_logged" && eventType !== "agent_work_started") {
    return null;
  }
  const note = meta?.note;
  return typeof note === "string" && note.trim() ? note : null;
}

const ACTIVITY_ICON: Record<string, string> = {
  task_created: "✨",
  task_duplicated: "📄",
  title_changed: "✏️",
  status_changed: "🔄",
  priority_changed: "🚩",
  description_updated: "📝",
  assignee_added: "👤",
  assignee_removed: "👤",
  watcher_added: "👀",
  watcher_removed: "👀",
  due_date_set: "📅",
  due_date_changed: "📅",
  due_date_removed: "📅",
  tag_added: "🏷️",
  tag_removed: "🏷️",
  checklist_created: "☑️",
  checklist_deleted: "☑️",
  checklist_item_checked: "✅",
  checklist_item_unchecked: "⬜",
  custom_field_value_set: "🧩",
  custom_field_value_cleared: "🧩",
  dependency_added: "🔗",
  dependency_removed: "🔗",
  attachment_uploaded: "📎",
  attachment_deleted: "🗑️",
  task_archived: "📦",
  task_unarchived: "📤",
  task_deleted: "🗑️",
  task_restored: "♻️",
  task_moved: "🔀",
  time_logged: "⏱️",
  timer_started: "▶️",
  timer_stopped: "⏸️",
  comment_added: "💬",
  subtask_created: "➕",
  subtask_completed: "✅",
  sprint_assigned: "🏁",
  sprint_unassigned: "🏁",
};

const DEFAULT_ACTIVITY_ICON = "🔹";

/**
 * Icon shown next to each Recent Activity row, keyed by `eventType`. A
 * `status_changed` row that lands on a COMPLETED-category status shows ✅
 * instead of the generic 🔄 — `toDashboardCategory` is only meaningful for
 * that one event type, everything else ignores it.
 */
export function activityIcon(
  eventType: string,
  toDashboardCategory?: DashboardCategory | null
): string {
  if (eventType === "status_changed" && toDashboardCategory === "COMPLETED") {
    return "✅";
  }
  return ACTIVITY_ICON[eventType] ?? DEFAULT_ACTIVITY_ICON;
}
