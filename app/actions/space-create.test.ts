import { beforeEach, describe, expect, it, vi } from "vitest";

// createSpace is a thin wrapper over the shared project service: it must pass
// the form fields (including copyStatusesFrom) through and map the result.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  createProject: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/services/project-create-service", () => ({
  createProject: h.createProject,
}));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(),
}));
vi.mock("@/lib/trash", () => ({ deleteStorageForTasks: vi.fn() }));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import { createSpace } from "@/app/actions/space";

beforeEach(() => {
  h.getSession.mockReset();
  h.createProject.mockReset();
  h.getSession.mockResolvedValue({
    user: { id: "u1", name: "Dana", email: "d@x.io" },
  });
});

describe("createSpace", () => {
  it("passes copyStatusesFrom to the service and maps the result", async () => {
    h.createProject.mockResolvedValue({
      ok: true,
      workspaceId: "ws-1",
      projectId: "p1",
      listId: "l1",
      listName: "List",
      statuses: [],
    });

    const res = await createSpace("ws-1", {
      name: "P",
      color: "#3B82F6",
      isPrivate: false,
      copyStatusesFrom: "space-S",
    });

    expect(h.createProject).toHaveBeenCalledWith(
      expect.objectContaining({ source: "web", userId: "u1" }),
      expect.objectContaining({
        workspaceId: "ws-1",
        copyStatusesFrom: "space-S",
      })
    );
    expect(res).toEqual({ spaceId: "p1", listId: "l1" });
  });

  it("createSpace passes statusTemplate through", async () => {
    h.createProject.mockResolvedValue({
      ok: true,
      workspaceId: "ws-1",
      projectId: "p1",
      listId: "l1",
      listName: "List",
      statuses: [],
    });

    const res = await createSpace("ws-1", {
      name: "P",
      color: "#3B82F6",
      isPrivate: false,
      statusTemplate: "full_workflow",
    });

    expect(h.createProject).toHaveBeenCalledWith(
      expect.objectContaining({ source: "web", userId: "u1" }),
      expect.objectContaining({
        workspaceId: "ws-1",
        statusTemplate: "full_workflow",
      })
    );
    expect(res).toEqual({ spaceId: "p1", listId: "l1" });
  });

  it("returns the service error when a template and a copy source are both given", async () => {
    h.createProject.mockResolvedValue({
      error: "Pass copyStatusesFrom or statusTemplate, not both.",
    });

    const res = await createSpace("ws-1", {
      name: "P",
      color: "#3B82F6",
      isPrivate: false,
      statusTemplate: "default",
      copyStatusesFrom: "space-S",
    });

    expect(res).toEqual({
      error: "Pass copyStatusesFrom or statusTemplate, not both.",
    });
  });

  it("ignores a workspaceId smuggled into the form data", async () => {
    h.createProject.mockResolvedValue({
      ok: true,
      workspaceId: "ws-1",
      projectId: "p1",
      listId: "l1",
      listName: "List",
      statuses: [],
    });

    await createSpace("ws-1", {
      name: "P",
      color: "#3B82F6",
      isPrivate: false,
      // A server action takes any JSON the client sends, so the extra field
      // can arrive even though the type does not allow it.
      workspaceId: "ws-other",
    } as Parameters<typeof createSpace>[1]);

    expect(h.createProject).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ workspaceId: "ws-1" })
    );
  });

  it("returns the service error message", async () => {
    h.createProject.mockResolvedValue({
      error: "Project to copy statuses from not found",
    });

    const res = await createSpace("ws-1", {
      name: "P",
      color: "#3B82F6",
      isPrivate: false,
      copyStatusesFrom: "space-S",
    });

    expect(res).toEqual({ error: "Project to copy statuses from not found" });
  });

  it("returns Unauthorized without a session", async () => {
    h.getSession.mockResolvedValue(null);

    const res = await createSpace("ws-1", {
      name: "P",
      color: "#3B82F6",
      isPrivate: false,
    });

    expect(res).toEqual({ error: "Unauthorized" });
    expect(h.createProject).not.toHaveBeenCalled();
  });
});
