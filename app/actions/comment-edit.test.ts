import { beforeEach, describe, expect, it, vi } from "vitest";

// The web editComment is a thin wrapper: session -> webActor -> the shared
// service. The service's own rules are tested in comment-service.test.ts.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  editComment: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(),
}));
vi.mock("@/lib/permissions", () => ({
  canAccessSpace: vi.fn(),
  getSpacePermission: vi.fn(),
  hasPermissionLevel: vi.fn(),
}));
vi.mock("@/lib/services/comment-service", () => ({
  editComment: h.editComment,
  createComment: vi.fn(),
  listComments: vi.fn(),
}));

import { editComment } from "@/app/actions/comment";

const body = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "hi" }] }],
};

beforeEach(() => {
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({
    user: { id: "u1", name: "U", email: "u@x.io" },
  });
  h.editComment.mockResolvedValue({
    ok: true,
    changed: true,
    taskId: "t1",
    workspaceId: "ws-1",
  });
});

describe("editComment (web action)", () => {
  it("Unauthorized without a session", async () => {
    h.getSession.mockResolvedValue(null);
    expect(await editComment("ws", "sp", null, "c1", body)).toEqual({
      error: "Unauthorized",
    });
    expect(h.editComment).not.toHaveBeenCalled();
  });

  it("passes the web actor and body to the service", async () => {
    expect(await editComment("ws", "sp", null, "c1", body)).toEqual({
      ok: true,
    });
    expect(h.editComment).toHaveBeenCalledTimes(1);
    const [actor, commentId, sentBody, opts] = h.editComment.mock.calls[0];
    expect(actor).toMatchObject({
      userId: "u1",
      source: "web",
      scope: "write",
    });
    expect(commentId).toBe("c1");
    expect(sentBody).toBe(body);
    expect(opts).toBeUndefined();
  });

  it("returns the service error as { error }", async () => {
    h.editComment.mockResolvedValue({ error: "Comment not found" });
    expect(await editComment("ws", "sp", null, "c1", body)).toEqual({
      error: "Comment not found",
    });
  });
});
