import { beforeEach, describe, expect, it, vi } from "vitest";
import { authz, dbState } from "@/test/authz-mock";

// Workspace Overview's Recent Activity names the agent that acted, and for a
// session the named agent it ran under ("via").

const h = vi.hoisted(() => ({ getSession: vi.fn() }));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({
  // Run the loader straight away: the cache is not what is under test.
  unstable_cache: (fn: () => unknown) => fn,
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/user-timezone", () => ({
  getUserTimezone: vi.fn(async () => "UTC"),
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import { getWorkspaceOverview } from "@/app/actions/workspace-overview";

const baseRow = {
  id: "a1",
  taskId: "t1",
  taskSeq: 7,
  taskTitle: "Fix login",
  spaceId: "sp-1",
  spaceName: "Web",
  eventType: "task_created",
  meta: {},
  createdAt: new Date("2026-01-01T00:00:00Z"),
  actorName: "Olivia Owner",
  actorEmail: "olivia@example.com",
  actorImage: null,
  actorAgentId: null,
  actorAgentName: null,
  actorAgentImage: null,
  actorAgentParentId: null,
  actorAgentParentName: null,
};

// With no tasks, sprints or status changes the overview runs these selects in
// order: tasks, spaces, sprints, lists (first list per project), status changes,
// members, then recent activity.
const EMPTY_SELECTS_BEFORE_ACTIVITY = 6;

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.getSession.mockReset().mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "OWNER" };
  authz.spaces = { "sp-1": "ws-1" };
});

describe("getWorkspaceOverview: recent activity agent via", () => {
  it("a session's row carries actorAgentVia, the others null", async () => {
    dbState.selectQueue = [
      ...Array.from({ length: EMPTY_SELECTS_BEFORE_ACTIVITY }, () => []),
      [
        {
          ...baseRow,
          id: "a1",
          actorAgentId: "s-1",
          actorAgentName: "Claude Code · 3fa2",
          actorAgentParentId: "ag-1",
          actorAgentParentName: "Triage bot",
        },
        {
          ...baseRow,
          id: "a2",
          actorAgentId: "s-2",
          actorAgentName: "Claude Code laptop · 9c1d",
        },
        {
          ...baseRow,
          id: "a3",
          actorAgentId: "s-3",
          actorAgentName: "Claude Code · 77aa",
          actorAgentParentId: "ag-gone",
          actorAgentParentName: null,
        },
        { ...baseRow, id: "a4" },
      ],
    ];

    const res = await getWorkspaceOverview("ws-1");

    const entries = (res as { recentActivity: Record<string, unknown>[] })
      .recentActivity;
    expect(
      entries.map((e) => [e.id, e.actorAgentName, e.actorAgentVia])
    ).toEqual([
      ["a1", "Claude Code · 3fa2", "Triage bot"],
      ["a2", "Claude Code laptop · 9c1d", null],
      ["a3", "Claude Code · 77aa", "Deleted agent"],
      ["a4", null, null],
    ]);
    // The parent columns are a join detail, not part of the payload.
    expect(entries[0]).not.toHaveProperty("actorAgentParentId");
    expect(entries[0]).not.toHaveProperty("actorAgentParentName");
  });
});
