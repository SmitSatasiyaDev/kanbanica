import { describe, expect, it } from "vitest";
import { roleBadgeText, templateShortLabel } from "@/lib/status-settings-ui";
import {
  DEFAULT_STATUSES,
  FULL_WORKFLOW_STATUSES,
  STATUS_ROLES,
  STATUS_ROLE_LABELS,
} from "@/lib/status-templates";

describe("roleBadgeText", () => {
  it("is null without a role", () => {
    expect(roleBadgeText("Todo", null)).toBeNull();
  });

  it("is null when the name already says the role", () => {
    expect(roleBadgeText("Todo", "todo")).toBeNull();
    expect(roleBadgeText("DONE", "done")).toBeNull();
    expect(roleBadgeText(" In progress ", "in_progress")).toBeNull();
    expect(roleBadgeText("On Hold", "on_hold")).toBeNull();
  });

  it("labels a role that differs from the name", () => {
    expect(roleBadgeText("Waiting on You", "waiting_on_owner")).toBe(
      "Role: Waiting on owner"
    );
    expect(roleBadgeText("Plans", "backlog")).toBe("Role: Backlog");
  });

  it("covers every role", () => {
    for (const role of STATUS_ROLES) {
      expect(roleBadgeText("Something else", role)).toBe(
        `Role: ${STATUS_ROLE_LABELS[role]}`
      );
    }
  });
});

describe("templateShortLabel", () => {
  it("counts the statuses from the template", () => {
    expect(templateShortLabel("default")).toBe(
      `Default (${DEFAULT_STATUSES.length} statuses)`
    );
    expect(templateShortLabel("full_workflow")).toBe(
      `Full workflow (${FULL_WORKFLOW_STATUSES.length} statuses)`
    );
  });

  it("is short enough to stay on one line in the select", () => {
    expect(templateShortLabel("full_workflow").length).toBeLessThan(32);
  });
});
