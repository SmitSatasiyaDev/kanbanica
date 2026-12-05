import { describe, expect, it } from "vitest";
import type { StatusRole, StatusType } from "@/lib/status-templates";
import {
  DASHBOARD_CATEGORIES,
  DASHBOARD_CATEGORY_BY_TYPE,
  DEFAULT_STATUSES,
  FULL_WORKFLOW_STATUSES,
  pickDoneStatus,
  pickLandingStatus,
  ROLE_STATUS_TYPE,
  ROLE_TYPE_ERRORS,
  roleFitsType,
  STATUS_ROLE_LABELS,
  STATUS_ROLES,
  STATUS_TEMPLATE_IDS,
  STATUS_TEMPLATES,
  STATUS_TYPES,
  TEMPLATE_AND_COPY_ERROR,
} from "@/lib/status-templates";

describe("status templates", () => {
  it("full_workflow is the owner's nine statuses in order", () => {
    expect(FULL_WORKFLOW_STATUSES).toEqual([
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
    ]);
  });

  it("every seed's role fits its type", () => {
    for (const seed of [...DEFAULT_STATUSES, ...FULL_WORKFLOW_STATUSES]) {
      expect(seed.role).not.toBeNull();
      expect(roleFitsType(seed.role as StatusRole, seed.type)).toBe(true);
    }
  });

  it("full_workflow uses each role exactly once", () => {
    expect(FULL_WORKFLOW_STATUSES.map((s) => s.role)).toEqual([
      ...STATUS_ROLES,
    ]);
  });

  it("default keeps today's four names and colors and adds roles", () => {
    expect(DEFAULT_STATUSES).toEqual([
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
    ]);
  });

  it("registers both templates with their labels", () => {
    expect([...STATUS_TEMPLATE_IDS]).toEqual(["default", "full_workflow"]);
    expect(STATUS_TEMPLATES.default).toEqual({
      label: "Default (Todo, In Progress, Review, Done)",
      seeds: DEFAULT_STATUSES,
    });
    expect(STATUS_TEMPLATES.full_workflow).toEqual({
      label:
        "Full workflow (Plans, Todo, On Hold, In Progress, In Review, Waiting on You, Blocked, Done, Cancelled)",
      seeds: FULL_WORKFLOW_STATUSES,
    });
    expect(TEMPLATE_AND_COPY_ERROR).toBe(
      "Pass copyStatusesFrom or statusTemplate, not both."
    );
  });
});

describe("status roles", () => {
  it("lists the nine roles and binds each to a type", () => {
    expect([...STATUS_ROLES]).toEqual([
      "backlog",
      "todo",
      "on_hold",
      "in_progress",
      "in_review",
      "waiting_on_owner",
      "blocked",
      "done",
      "cancelled",
    ]);
    expect(ROLE_STATUS_TYPE).toEqual({
      backlog: "OPEN",
      todo: "OPEN",
      on_hold: "OPEN",
      in_progress: "ACTIVE",
      in_review: "ACTIVE",
      waiting_on_owner: "ACTIVE",
      blocked: "ACTIVE",
      done: "CLOSED",
      cancelled: "CLOSED",
    });
  });

  it("labels every role", () => {
    expect(STATUS_ROLE_LABELS).toEqual({
      backlog: "Backlog",
      todo: "Todo",
      on_hold: "On hold",
      in_progress: "In progress",
      in_review: "In review",
      waiting_on_owner: "Waiting on owner",
      blocked: "Blocked",
      done: "Done",
      cancelled: "Cancelled",
    });
  });

  it("roleFitsType matches the binding for every role and type", () => {
    for (const role of STATUS_ROLES) {
      for (const type of STATUS_TYPES) {
        expect(roleFitsType(role, type)).toBe(ROLE_STATUS_TYPE[role] === type);
      }
    }
  });

  it("carries one exact error per type", () => {
    expect(ROLE_TYPE_ERRORS).toEqual({
      OPEN: "The roles backlog, todo and on_hold need an OPEN status.",
      ACTIVE:
        "The roles in_progress, in_review, waiting_on_owner and blocked need an ACTIVE status.",
      CLOSED: "The roles done and cancelled need a CLOSED status.",
    });
  });
});

describe("moved status constants", () => {
  it("keeps the type and category sets and the default category per type", () => {
    expect([...STATUS_TYPES]).toEqual(["OPEN", "ACTIVE", "CLOSED"]);
    expect([...DASHBOARD_CATEGORIES]).toEqual([
      "OPEN",
      "WORKING",
      "REVIEW",
      "COMPLETED",
    ]);
    expect(DASHBOARD_CATEGORY_BY_TYPE).toEqual({
      OPEN: "OPEN",
      ACTIVE: "WORKING",
      CLOSED: "COMPLETED",
    });
  });
});

type Row = {
  id: string;
  type: StatusType;
  role: StatusRole | null;
  orderIndex: number;
};
const row = (
  id: string,
  type: StatusType,
  role: StatusRole | null,
  orderIndex: number
): Row => ({ id, type, role, orderIndex });

describe("pickLandingStatus", () => {
  it("takes the todo role even when an OPEN status comes first", () => {
    const rows = [
      row("plans", "OPEN", "backlog", 1000),
      row("todo", "OPEN", "todo", 2000),
      row("wip", "ACTIVE", "in_progress", 3000),
    ];
    expect(pickLandingStatus(rows)?.id).toBe("todo");
  });

  it("takes the first todo by board order when several share the role", () => {
    const rows = [
      row("b", "OPEN", "todo", 3000),
      row("a", "OPEN", "todo", 1000),
    ];
    expect(pickLandingStatus(rows)?.id).toBe("a");
  });

  it("falls back to the first OPEN status when no role is todo", () => {
    const rows = [
      row("wip", "ACTIVE", null, 1000),
      row("open2", "OPEN", null, 3000),
      row("open1", "OPEN", null, 2000),
      row("done", "CLOSED", null, 4000),
    ];
    expect(pickLandingStatus(rows)?.id).toBe("open1");
  });

  it("falls back to the first status when none is OPEN", () => {
    const rows = [
      row("done", "CLOSED", null, 2000),
      row("wip", "ACTIVE", null, 1000),
    ];
    expect(pickLandingStatus(rows)?.id).toBe("wip");
  });

  it("breaks an order index tie by id and ignores input order", () => {
    const rows = [row("y", "OPEN", null, 1000), row("x", "OPEN", null, 1000)];
    expect(pickLandingStatus(rows)?.id).toBe("x");
  });

  // The SQL twin orders ids with COLLATE "C" (lib/status-landing.ts), which is
  // code-unit order: the same as `<` on an ASCII string in JavaScript.
  it("breaks an order index tie by code-unit id order, like COLLATE C", () => {
    const tie = (a: string, b: string) =>
      pickLandingStatus([
        row(b, "OPEN", null, 1000),
        row(a, "OPEN", null, 1000),
      ])?.id;
    expect(tie("B", "a")).toBe("B");
    expect(tie("9", "a")).toBe("9");
    expect(tie("a-b", "ab")).toBe("a-b");
  });

  it("treats a missing role like null and returns the row itself", () => {
    const legacy = { id: "t", type: "OPEN" as const, orderIndex: 1 };
    expect(pickLandingStatus([legacy])).toBe(legacy);
  });

  it("returns null for no statuses", () => {
    expect(pickLandingStatus([])).toBeNull();
  });
});

describe("pickDoneStatus", () => {
  it("takes the done role, not an earlier cancelled status", () => {
    const rows = [
      row("cancelled", "CLOSED", "cancelled", 1000),
      row("done", "CLOSED", "done", 2000),
    ];
    expect(pickDoneStatus(rows)?.id).toBe("done");
  });

  it("falls back to the first CLOSED status", () => {
    const rows = [
      row("open", "OPEN", "todo", 1000),
      row("c2", "CLOSED", null, 3000),
      row("c1", "CLOSED", "cancelled", 2000),
    ];
    expect(pickDoneStatus(rows)?.id).toBe("c1");
  });

  it("ignores a done role on a status that is not CLOSED", () => {
    const rows = [
      {
        id: "odd",
        type: "ACTIVE" as const,
        role: "done" as StatusRole,
        orderIndex: 1,
      },
      row("closed", "CLOSED", null, 2),
    ];
    expect(pickDoneStatus(rows)?.id).toBe("closed");
  });

  it("returns null when no status is CLOSED", () => {
    expect(pickDoneStatus([row("open", "OPEN", "todo", 1)])).toBeNull();
    expect(pickDoneStatus([])).toBeNull();
  });
});
