// Status types, roles and the templates a new list can start from. Pure and
// client-safe: no database import. `lib/services/status-service.ts`
// re-exports the type and category constants, so server code keeps its imports.

export const STATUS_TYPES = ["OPEN", "ACTIVE", "CLOSED"] as const;
export const DASHBOARD_CATEGORIES = [
  "OPEN",
  "WORKING",
  "REVIEW",
  "COMPLETED",
] as const;
export type StatusType = (typeof STATUS_TYPES)[number];
export type DashboardCategory = (typeof DASHBOARD_CATEGORIES)[number];

// The category a status gets when its type changes and the caller names none.
export const DASHBOARD_CATEGORY_BY_TYPE: Record<StatusType, DashboardCategory> =
  {
    OPEN: "OPEN",
    ACTIVE: "WORKING",
    CLOSED: "COMPLETED",
  };

// ─── Roles ────────────────────────────────────────────────────────────────────

// What a status means, apart from its name. Nullable on a status. Several
// statuses of one list may share a role; readers take the first by board order.
export const STATUS_ROLES = [
  "backlog",
  "todo",
  "on_hold",
  "in_progress",
  "in_review",
  "waiting_on_owner",
  "blocked",
  "done",
  "cancelled",
] as const;
export type StatusRole = (typeof STATUS_ROLES)[number];

// A role fits one status type only. A CHECK constraint enforces the same
// binding in the database.
export const ROLE_STATUS_TYPE: Record<StatusRole, StatusType> = {
  backlog: "OPEN",
  todo: "OPEN",
  on_hold: "OPEN",
  in_progress: "ACTIVE",
  in_review: "ACTIVE",
  waiting_on_owner: "ACTIVE",
  blocked: "ACTIVE",
  done: "CLOSED",
  cancelled: "CLOSED",
};

export const STATUS_ROLE_LABELS: Record<StatusRole, string> = {
  backlog: "Backlog",
  todo: "Todo",
  on_hold: "On hold",
  in_progress: "In progress",
  in_review: "In review",
  waiting_on_owner: "Waiting on owner",
  blocked: "Blocked",
  done: "Done",
  cancelled: "Cancelled",
};

// The error for a role that does not fit the status type it was set on, keyed
// by the type the role needs.
export const ROLE_TYPE_ERRORS: Record<StatusType, string> = {
  OPEN: "The roles backlog, todo and on_hold need an OPEN status.",
  ACTIVE:
    "The roles in_progress, in_review, waiting_on_owner and blocked need an ACTIVE status.",
  CLOSED: "The roles done and cancelled need a CLOSED status.",
};

export function roleFitsType(role: StatusRole, type: StatusType): boolean {
  return ROLE_STATUS_TYPE[role] === type;
}

// ─── Seeds and templates ──────────────────────────────────────────────────────

export type StatusSeed = {
  name: string;
  color: string;
  type: StatusType;
  dashboardCategory: DashboardCategory;
  orderIndex: number;
  role: StatusRole | null;
};

// The one source for the statuses every new list starts with.
export const DEFAULT_STATUSES: readonly StatusSeed[] = [
  {
    name: "Todo",
    color: "#6B7280",
    type: "OPEN",
    dashboardCategory: "OPEN",
    orderIndex: 1000,
    role: "todo",
  },
  {
    name: "In Progress",
    color: "#3B82F6",
    type: "ACTIVE",
    dashboardCategory: "WORKING",
    orderIndex: 2000,
    role: "in_progress",
  },
  {
    name: "Review",
    color: "#F59E0B",
    type: "ACTIVE",
    dashboardCategory: "REVIEW",
    orderIndex: 3000,
    role: "in_review",
  },
  {
    name: "Done",
    color: "#10B981",
    type: "CLOSED",
    dashboardCategory: "COMPLETED",
    orderIndex: 4000,
    role: "done",
  },
];

// The owner's nine statuses, in board order: OPEN, ACTIVE, then CLOSED, the
// same scheme a reorder writes (1000, 2000, ...).
export const FULL_WORKFLOW_STATUSES: readonly StatusSeed[] = [
  {
    name: "Plans",
    color: "#A78BFA",
    type: "OPEN",
    dashboardCategory: "OPEN",
    orderIndex: 1000,
    role: "backlog",
  },
  {
    name: "Todo",
    color: "#94A3B8",
    type: "OPEN",
    dashboardCategory: "OPEN",
    orderIndex: 2000,
    role: "todo",
  },
  {
    name: "On Hold",
    color: "#F97316",
    type: "OPEN",
    dashboardCategory: "OPEN",
    orderIndex: 3000,
    role: "on_hold",
  },
  {
    name: "In Progress",
    color: "#3B82F6",
    type: "ACTIVE",
    dashboardCategory: "WORKING",
    orderIndex: 4000,
    role: "in_progress",
  },
  {
    name: "In Review",
    color: "#EAB308",
    type: "ACTIVE",
    dashboardCategory: "REVIEW",
    orderIndex: 5000,
    role: "in_review",
  },
  {
    name: "Waiting on You",
    color: "#EC4899",
    type: "ACTIVE",
    dashboardCategory: "REVIEW",
    orderIndex: 6000,
    role: "waiting_on_owner",
  },
  {
    name: "Blocked",
    color: "#EF4444",
    type: "ACTIVE",
    dashboardCategory: "REVIEW",
    orderIndex: 7000,
    role: "blocked",
  },
  {
    name: "Done",
    color: "#22C55E",
    type: "CLOSED",
    dashboardCategory: "COMPLETED",
    orderIndex: 8000,
    role: "done",
  },
  {
    name: "Cancelled",
    color: "#6B7280",
    type: "CLOSED",
    dashboardCategory: "COMPLETED",
    orderIndex: 9000,
    role: "cancelled",
  },
];

export const STATUS_TEMPLATE_IDS = ["default", "full_workflow"] as const;
export type StatusTemplateId = (typeof STATUS_TEMPLATE_IDS)[number];

export const STATUS_TEMPLATES: Record<
  StatusTemplateId,
  { label: string; seeds: readonly StatusSeed[] }
> = {
  default: {
    label: "Default (Todo, In Progress, Review, Done)",
    seeds: DEFAULT_STATUSES,
  },
  full_workflow: {
    label:
      "Full workflow (Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled)",
    seeds: FULL_WORKFLOW_STATUSES,
  },
};

export const TEMPLATE_AND_COPY_ERROR =
  "Pass copyStatusesFrom or statusTemplate, not both.";

// ─── Landing and done status ──────────────────────────────────────────────────

// The fields the pickers read. `role` may be missing on a row loaded before
// roles were selected; it counts as null.
export type StatusPickRow = {
  id: string;
  type: StatusType;
  role?: StatusRole | null;
  orderIndex: number;
};

// Rank, then `orderIndex`, then id. `<` on strings is code-unit order, which is
// what the SQL twins (lib/status-landing.ts) get with `id COLLATE "C"`.
function firstByRank<T extends StatusPickRow>(
  rows: readonly T[],
  rank: (row: T) => number
): T | null {
  let best: T | null = null;
  let bestRank = 0;
  for (const row of rows) {
    const r = rank(row);
    if (
      best === null ||
      r < bestRank ||
      (r === bestRank &&
        (row.orderIndex < best.orderIndex ||
          (row.orderIndex === best.orderIndex && row.id < best.id)))
    ) {
      best = row;
      bestRank = r;
    }
  }
  return best;
}

// Where a task created without a status lands: the first status with role
// `todo` (board order), else the first OPEN status, else the first status.
// The same order as `landingStatusId` (lib/status-landing.ts), for callers that
// already hold the list's statuses. Null for a list with none.
export function pickLandingStatus<T extends StatusPickRow>(
  statuses: readonly T[]
): T | null {
  return firstByRank(statuses, (s) =>
    s.role === "todo" ? 0 : s.type === "OPEN" ? 1 : 2
  );
}

// The status a finished task moves to: the first CLOSED status with role
// `done` (board order), else the first CLOSED status. Null when the list has
// no CLOSED status. The same order as `doneStatusId`.
export function pickDoneStatus<T extends StatusPickRow>(
  statuses: readonly T[]
): T | null {
  return firstByRank(
    statuses.filter((s) => s.type === "CLOSED"),
    (s) => (s.role === "done" ? 0 : 1)
  );
}
