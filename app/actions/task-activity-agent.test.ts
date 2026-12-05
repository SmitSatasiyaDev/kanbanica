import { beforeEach, describe, expect, it, vi } from "vitest";
import { authz, dbState, taskCtx } from "@/test/authz-mock";

// getTaskActivity returns who acted: the owner's user fields plus the agent
// that acted for them, if any. Agent author is derived from agent_id.

const h = vi.hoisted(() => ({ getSession: vi.fn() }));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/workspace-limits", () => ({ requireTaskCapacity: vi.fn() }));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(),
}));
vi.mock("@/lib/notifications/create-bulk-notifications", () => ({
  createBulkNotifications: vi.fn(),
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (importOriginal) =>
  (await import("@/test/authz-mock")).taskContextMock(importOriginal)
);

import { getTaskActivity } from "@/app/actions/task";

const baseRow = {
  id: "a1",
  eventType: "task_created",
  meta: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  userId: "owner-1",
  name: "Olivia Owner",
  email: "olivia@example.com",
  image: null,
  agentId: null,
  agentName: null,
  agentImage: null,
};

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.getSession.mockReset().mockResolvedValue({ user: { id: "owner-1" } });
  authz.memberships = { "ws-1": "OWNER" };
  authz.spaces = { "sp-1": "ws-1" };
  authz.resolveTaskContext.mockResolvedValue(
    taskCtx({ workspaceId: "ws-1", spaceId: "sp-1", taskId: "t1" })
  );
});

describe("getTaskActivity — agent authors", () => {
  it("returns agent fields for agent rows", async () => {
    dbState.selectQueue.push([
      {
        ...baseRow,
        agentId: "ag-1",
        agentName: "Triage bot",
        agentImage: "avatars/agents/ag-1/x.webp",
      },
    ]);

    const res = await getTaskActivity("ws-1", "sp-1", "t1");

    expect(res).toMatchObject({
      logs: [
        {
          id: "a1",
          userId: "owner-1",
          name: "Olivia Owner",
          agentId: "ag-1",
          agentName: "Triage bot",
          agentImage: "avatars/agents/ag-1/x.webp",
        },
      ],
    });
  });

  it("a deleted agent's row reads Deleted agent", async () => {
    dbState.selectQueue.push([
      { ...baseRow, agentId: "ag-gone", agentName: null, agentImage: null },
    ]);

    const res = await getTaskActivity("ws-1", "sp-1", "t1");

    expect(res).toMatchObject({
      logs: [
        {
          agentId: "ag-gone",
          agentName: "Deleted agent",
          agentImage: null,
          // The owner stays the user of record; never shown as the author.
          name: "Olivia Owner",
        },
      ],
    });
  });

  it("session rows carry agentVia when started on an agent token", async () => {
    dbState.selectQueue.push([
      {
        ...baseRow,
        agentId: "s-1",
        agentName: "Claude Code · 3fa2",
        agentParentId: "ag-1",
        agentParentName: "Triage bot",
      },
    ]);

    const res = await getTaskActivity("ws-1", "sp-1", "t1");

    expect(res).toMatchObject({
      logs: [{ agentName: "Claude Code · 3fa2", agentVia: "Triage bot" }],
    });
    // The parent columns are a join detail, not part of the payload.
    const logs = (res as { logs: Record<string, unknown>[] }).logs;
    expect(logs[0]).not.toHaveProperty("agentParentId");
    expect(logs[0]).not.toHaveProperty("agentParentName");
  });

  it("a session whose named agent was deleted reads via Deleted agent", async () => {
    dbState.selectQueue.push([
      {
        ...baseRow,
        agentId: "s-1",
        agentName: "Claude Code · 3fa2",
        agentParentId: "ag-gone",
        agentParentName: null,
      },
    ]);

    const res = await getTaskActivity("ws-1", "sp-1", "t1");

    expect(res).toMatchObject({ logs: [{ agentVia: "Deleted agent" }] });
  });

  it("personal-token sessions have agentVia null", async () => {
    dbState.selectQueue.push([
      {
        ...baseRow,
        agentId: "s-2",
        agentName: "Claude Code laptop · 9c1d",
        agentParentId: null,
        agentParentName: null,
      },
      // a human row, and a named agent's own row
      baseRow,
      {
        ...baseRow,
        agentId: "ag-1",
        agentName: "Triage bot",
        agentParentId: null,
        agentParentName: null,
      },
    ]);

    const res = await getTaskActivity("ws-1", "sp-1", "t1");

    expect(res).toMatchObject({
      logs: [{ agentVia: null }, { agentVia: null }, { agentVia: null }],
    });
  });

  it("human rows have null agent fields", async () => {
    dbState.selectQueue.push([baseRow]);

    const res = await getTaskActivity("ws-1", "sp-1", "t1");

    expect(res).toMatchObject({
      logs: [{ agentId: null, agentName: null, agentImage: null }],
    });
  });
});

describe("getTaskActivity: link and dependency targets in other projects", () => {
  it("strips the title of a target in a project the viewer can't open, keeps the rest", async () => {
    authz.spaces = { "sp-1": "ws-1", "sp-hidden": "ws-1" };
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/sp-1": "view" };
    dbState.selectQueue.push(
      [
        {
          ...baseRow,
          id: "a1",
          eventType: "link_added",
          meta: {
            kind: "relates_to",
            targetTaskId: "t-hidden",
            target_title: "Secret plan",
            target_number: 45,
          },
        },
        {
          ...baseRow,
          id: "a2",
          eventType: "link_added",
          meta: {
            kind: "relates_to",
            targetTaskId: "t-open",
            target_title: "Open task",
            target_number: 3,
          },
        },
        {
          ...baseRow,
          id: "a3",
          eventType: "dependency_added",
          meta: {
            dependsOnTaskId: "t-hidden",
            depends_on_task_title: "Secret plan",
          },
        },
      ],
      // One lookup for every target on the page.
      [
        { id: "t-hidden", spaceId: "sp-hidden" },
        { id: "t-open", spaceId: "sp-1" },
      ]
    );

    const res = await getTaskActivity("ws-1", "sp-1", "t1");

    const logs = (res as { logs: { id: string; meta: unknown }[] }).logs;
    expect(logs.map((l) => [l.id, l.meta])).toEqual([
      ["a1", { kind: "relates_to", targetTaskId: "t-hidden" }],
      [
        "a2",
        {
          kind: "relates_to",
          targetTaskId: "t-open",
          target_title: "Open task",
          target_number: 3,
        },
      ],
      ["a3", { dependsOnTaskId: "t-hidden" }],
    ]);
    expect(JSON.stringify(res)).not.toContain("Secret plan");
    expect(dbState.selectLog).toHaveLength(2);
  });
});
