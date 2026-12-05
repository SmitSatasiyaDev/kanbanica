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

  it("human rows have null agent fields", async () => {
    dbState.selectQueue.push([baseRow]);

    const res = await getTaskActivity("ws-1", "sp-1", "t1");

    expect(res).toMatchObject({
      logs: [{ agentId: null, agentName: null, agentImage: null }],
    });
  });
});
