import { beforeEach, describe, expect, it, vi } from "vitest";
import { authz, dbState } from "@/test/authz-mock";

// getTaskDetail hands the browser the task row. The row's `epic_id` is the raw
// id of an epic the viewer may not be able to open, so it must not be in the
// result; the epic the viewer can see is `epic`.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  loadTaskDetail: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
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
vi.mock("@/lib/services/task-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-service")>();
  return { ...actual, loadTaskDetail: h.loadTaskDetail };
});

import { getTaskDetail } from "@/app/actions/task";

beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({
    user: { id: "user-1", name: "Vera", email: "v@example.com" },
  });
});

describe("getTaskDetail and the raw epic id", () => {
  it("the returned task has no epicId, and the visible epic is kept", async () => {
    h.loadTaskDetail.mockResolvedValue({
      ok: true,
      task: {
        id: "t1",
        workspaceId: "ws-1",
        title: "Order history",
        epicId: "hidden-epic-uuid",
      },
      epic: null,
      epicProgress: null,
      epicMembers: [],
      epicTotalMembers: 0,
      canEdit: false,
    });
    dbState.selectQueue.push([{ cardKeyPrefix: "KAN" }]);

    const res = await getTaskDetail("ws-1", "sp-1", "t1");

    if ("error" in res) {
      throw new Error(`unexpected error: ${res.error}`);
    }
    expect(res.task).not.toHaveProperty("epicId");
    expect(res.task).toMatchObject({ id: "t1", title: "Order history" });
    expect(res.epic).toBeNull();
    expect(res.cardKeyPrefix).toBe("KAN");
    expect(JSON.stringify(res)).not.toContain("hidden-epic-uuid");
  });

  it("an epic the viewer can open stays in `epic`", async () => {
    h.loadTaskDetail.mockResolvedValue({
      ok: true,
      task: { id: "t1", workspaceId: "ws-1", title: "A", epicId: "e1" },
      epic: { id: "e1", seqNumber: 5, title: "Checkout" },
      epicProgress: null,
      epicMembers: [],
      epicTotalMembers: 0,
      canEdit: true,
    });
    dbState.selectQueue.push([{ cardKeyPrefix: null }]);

    const res = await getTaskDetail("ws-1", "sp-1", "t1");

    if ("error" in res) {
      throw new Error(`unexpected error: ${res.error}`);
    }
    expect(res.task).not.toHaveProperty("epicId");
    expect(res.epic).toEqual({ id: "e1", seqNumber: 5, title: "Checkout" });
    expect(res.cardKeyPrefix).toBeNull();
  });
});
