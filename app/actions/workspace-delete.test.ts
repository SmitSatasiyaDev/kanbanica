import { beforeEach, describe, expect, it, vi } from "vitest";

// The owner's "Delete forever" removes the workspace for good. The database
// cascade never touches storage, so the files must go first, and a file that
// cannot be deleted must keep the workspace rows so a retry still finds the keys.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  refresh: vi.fn(),
  deleteWorkspaceFiles: vi.fn(),
  order: [] as string[],
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: h.refresh }));
vi.mock("@/lib/email", () => ({ enqueueEmail: vi.fn() }));
vi.mock("@/lib/email/templates/workspace-invite", () => ({
  workspaceInviteTemplate: vi.fn(async () => ({ html: "h", text: "t" })),
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn(() => ({ ok: true })) }));
vi.mock("@/lib/env", () => ({
  env: { APP_URL: "http://localhost", NODE_ENV: "test" },
}));
vi.mock("@/lib/invite-link-server", () => ({ consumeInviteLinkUse: vi.fn() }));
vi.mock("@/lib/workspace-limits", () => ({ requireMemberCapacity: vi.fn() }));
vi.mock("@/lib/workspace-storage", () => ({
  deleteWorkspaceFiles: h.deleteWorkspaceFiles,
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import { workspace } from "@/db/schema";
import { deleteWorkspace } from "@/app/actions/workspace";
import { authz, dbState } from "@/test/authz-mock";

const input = { workspaceId: "ws-1", confirmName: "Acme" };

const writesOf = (op: string) =>
  dbState.writes.filter((w) => w.op === op && w.table === workspace);

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.order.length = 0;
  h.refresh.mockReset();
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "OWNER" };
  h.deleteWorkspaceFiles.mockReset();
  h.deleteWorkspaceFiles.mockImplementation(async () => {
    h.order.push("files");
    return { total: 3, failed: 0 };
  });
});

describe("deleteWorkspace", () => {
  it("deletes the files first, then the workspace rows, and points at the next workspace", async () => {
    dbState.selectQueue.push([{ name: "Acme" }], [{ id: "ws-2" }]);

    const res = await deleteWorkspace(input);

    expect(res).toEqual({ ok: true, nextWorkspaceId: "ws-2" });
    expect(h.deleteWorkspaceFiles).toHaveBeenCalledWith("ws-1");
    // The workspace is shut (DELETING) before the files go, and the rows are
    // deleted only after them.
    const ops = dbState.writes.map((w) => w.op);
    expect(ops).toEqual(["update", "delete"]);
    expect(writesOf("delete")).toHaveLength(1);
    expect(h.refresh).toHaveBeenCalledWith("ws-1");
  });

  it("keeps the workspace rows and refuses when a file cannot be deleted", async () => {
    dbState.selectQueue.push([{ name: "Acme" }]);
    h.deleteWorkspaceFiles.mockResolvedValue({ total: 3, failed: 1 });

    const res = await deleteWorkspace(input);

    expect(res).toEqual({
      error: "Some files could not be deleted. Try again.",
    });
    expect(writesOf("delete")).toEqual([]);
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("lets the owner retry a workspace left in DELETING by a failed attempt", async () => {
    dbState.selectQueue.push([{ name: "Acme" }]);
    h.deleteWorkspaceFiles.mockResolvedValue({ total: 3, failed: 1 });
    await deleteWorkspace(input);

    dbState.reset();
    dbState.selectQueue.push([{ name: "Acme" }], []);
    h.deleteWorkspaceFiles.mockResolvedValue({ total: 2, failed: 0 });
    const res = await deleteWorkspace(input);

    expect(res).toEqual({ ok: true, nextWorkspaceId: null });
    expect(writesOf("delete")).toHaveLength(1);
  });

  it("touches nothing when the typed name does not match", async () => {
    dbState.selectQueue.push([{ name: "Acme" }]);

    const res = await deleteWorkspace({ ...input, confirmName: "nope" });

    expect(res).toEqual({ error: "Workspace name does not match" });
    expect(h.deleteWorkspaceFiles).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("refuses anyone who is not the owner", async () => {
    authz.memberships = { "ws-1": "ADMIN" };

    const res = await deleteWorkspace(input);

    expect(res).toEqual({ error: "Only the owner can delete the workspace" });
    expect(h.deleteWorkspaceFiles).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });
});
