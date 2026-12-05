import { beforeEach, describe, expect, it, vi } from "vitest";
import { authz, dbState } from "@/test/authz-mock";

// The project activity feed names the agent that acted, and for a session the
// named agent it ran under ("via"). The parent columns stay a join detail.

const h = vi.hoisted(() => ({ getSession: vi.fn() }));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import { getSpaceActivity } from "@/app/actions/space-activity";

const baseRow = {
  id: "a1",
  taskId: "t1",
  taskTitle: "Fix login",
  taskSeq: 7,
  listId: "l1",
  listName: "Backlog",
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

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.getSession.mockReset().mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/sp-1": "view" };
});

describe("getSpaceActivity: agent via", () => {
  it("a session's row carries actorAgentVia, the others null", async () => {
    dbState.selectQueue.push([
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
    ]);

    const res = await getSpaceActivity("ws-1", "sp-1");

    if ("error" in res) {
      throw new Error(res.error);
    }
    const { entries } = res;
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

describe("getSpaceActivity: link and dependency targets in other projects", () => {
  it("strips the title of a target the viewer can't open and keeps one they can", async () => {
    authz.spaces = { "sp-1": "ws-1", "sp-hidden": "ws-1" };
    dbState.selectQueue.push(
      [
        {
          ...baseRow,
          id: "a1",
          eventType: "link_added",
          meta: {
            kind: "duplicate_of",
            targetTaskId: "t-hidden",
            target_title: "Secret plan",
            target_number: 45,
          },
        },
        {
          ...baseRow,
          id: "a2",
          eventType: "dependency_removed",
          meta: {
            dependsOnTaskId: "t-open",
            depends_on_task_title: "Open task",
          },
        },
      ],
      [
        { id: "t-hidden", spaceId: "sp-hidden" },
        { id: "t-open", spaceId: "sp-1" },
      ]
    );

    const res = await getSpaceActivity("ws-1", "sp-1");

    if ("error" in res) {
      throw new Error(res.error);
    }
    expect(res.entries.map((e) => [e.id, e.meta])).toEqual([
      ["a1", { kind: "duplicate_of", targetTaskId: "t-hidden" }],
      [
        "a2",
        { dependsOnTaskId: "t-open", depends_on_task_title: "Open task" },
      ],
    ]);
  });
});
