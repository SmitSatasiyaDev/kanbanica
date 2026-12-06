import { beforeEach, describe, expect, it, vi } from "vitest";

// The owner's "Delete forever" removes the workspace for good. The database
// cascade never touches storage, so the files must go first, and a file that
// cannot be deleted must keep the workspace rows so a retry still finds the keys.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  refresh: vi.fn(),
  audit: vi.fn(),
  deleteWorkspaceFiles: vi.fn(),
  deleteUnsentChannelUploads: vi.fn(),
  // What had been written to the database when each step ran.
  writesAt: {} as Record<string, string[]>,
  // The write count at every refreshWorkspace call, in call order.
  writesAtRefresh: [] as string[][],
  order: [] as string[],
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: h.refresh }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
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
  deleteUnsentChannelUploads: h.deleteUnsentChannelUploads,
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

const opsSoFar = () => dbState.writes.map((w) => w.op);

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.order.length = 0;
  h.writesAt = {};
  h.writesAtRefresh.length = 0;
  h.refresh.mockReset();
  h.refresh.mockImplementation(() => {
    h.writesAtRefresh.push(opsSoFar());
  });
  h.audit.mockReset();
  h.audit.mockImplementation(async () => {
    h.order.push("audit");
    h.writesAt.audit = opsSoFar();
  });
  h.getSession.mockResolvedValue({
    user: { id: "u1", email: "o@example.com" },
    session: {},
  });
  authz.memberships = { "ws-1": "OWNER" };
  h.deleteWorkspaceFiles.mockReset();
  h.deleteWorkspaceFiles.mockImplementation(async () => {
    h.order.push("files");
    h.writesAt.files = opsSoFar();
    return { total: 3, failed: 0 };
  });
  h.deleteUnsentChannelUploads.mockReset();
  h.deleteUnsentChannelUploads.mockImplementation(async () => {
    h.order.push("unsent");
    h.writesAt.unsent = opsSoFar();
  });
});

describe("deleteWorkspace", () => {
  it("shuts the workspace, deletes the files, then the rows, and points at the next workspace", async () => {
    dbState.selectQueue.push([{ name: "Acme" }], [{ id: "ws-2" }]);

    const res = await deleteWorkspace(input);

    expect(res).toEqual({ ok: true, nextWorkspaceId: "ws-2" });
    expect(h.deleteWorkspaceFiles).toHaveBeenCalledWith("ws-1");
    // Only the DELETING update had been written when the files went, so the
    // files go before the rows; the rows are deleted after them.
    expect(h.writesAt.files).toEqual(["update"]);
    expect(opsSoFar()).toEqual(["update", "delete"]);
    expect(writesOf("delete")).toHaveLength(1);
  });

  it("tells the members' open tabs while they still are members, and again after the delete", async () => {
    dbState.selectQueue.push([{ name: "Acme" }], []);

    await deleteWorkspace(input);

    // The first refresh runs after DELETING is set and before the cascade
    // removes the member rows the broadcast reads; the second clears caches.
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.refresh).toHaveBeenNthCalledWith(1, "ws-1");
    expect(h.refresh).toHaveBeenNthCalledWith(2, "ws-1");
    expect(h.writesAtRefresh).toEqual([["update"], ["update", "delete"]]);
  });

  it("waits for the first refresh to finish before it deletes any file or row", async () => {
    dbState.selectQueue.push([{ name: "Acme" }], []);
    // The broadcast reads the member rows asynchronously: a slow one must
    // still be done before the cascade removes them.
    h.refresh.mockImplementationOnce(async () => {
      h.writesAtRefresh.push(opsSoFar());
      await new Promise((resolve) => setTimeout(resolve, 25));
      h.order.push("refresh-done");
    });

    await deleteWorkspace(input);

    expect(h.order.indexOf("refresh-done")).toBeGreaterThanOrEqual(0);
    expect(h.order.indexOf("refresh-done")).toBeLessThan(
      h.order.indexOf("files")
    );
  });

  it("writes an audit row before the workspace rows are deleted", async () => {
    dbState.selectQueue.push([{ name: "Acme" }], []);

    await deleteWorkspace(input);

    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledWith({
      action: "workspace_deleted",
      actorId: "u1",
      actorEmail: "o@example.com",
      entityType: "workspace",
      entityId: "ws-1",
      description: 'Owner deleted workspace "Acme"',
    });
    // Files first, then the audit row, and the rows only after both.
    expect(h.order).toEqual(["files", "unsent", "audit"]);
    expect(h.writesAt.audit).toEqual(["update"]);
  });

  it("deletes the unsent channel upload rows after the files and before the workspace rows", async () => {
    dbState.selectQueue.push([{ name: "Acme" }], []);

    await deleteWorkspace(input);

    expect(h.deleteUnsentChannelUploads).toHaveBeenCalledWith("ws-1");
    expect(h.order.indexOf("unsent")).toBeGreaterThan(h.order.indexOf("files"));
    expect(h.writesAt.unsent).toEqual(["update"]);
  });

  it("keeps the workspace rows and refuses when a file cannot be deleted", async () => {
    dbState.selectQueue.push([{ name: "Acme" }]);
    h.deleteWorkspaceFiles.mockResolvedValue({ total: 3, failed: 1 });

    const res = await deleteWorkspace(input);

    expect(res).toEqual({
      error: "Some files could not be deleted. Try again.",
    });
    expect(writesOf("delete")).toEqual([]);
    expect(h.audit).not.toHaveBeenCalled();
    expect(h.deleteUnsentChannelUploads).not.toHaveBeenCalled();
    // The workspace is shut, so the members' tabs are told once.
    expect(h.refresh).toHaveBeenCalledTimes(1);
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
    expect(h.audit).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("refuses anyone who is not the owner", async () => {
    authz.memberships = { "ws-1": "ADMIN" };

    const res = await deleteWorkspace(input);

    expect(res).toEqual({ error: "Only the owner can delete the workspace" });
    expect(h.deleteWorkspaceFiles).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("refuses while an admin is impersonating the owner, and touches nothing", async () => {
    h.getSession.mockResolvedValue({
      user: { id: "u1", email: "o@example.com" },
      session: { impersonatedBy: "admin-1" },
    });
    dbState.selectQueue.push([{ name: "Acme" }]);

    const res = await deleteWorkspace(input);

    expect(res).toEqual({
      error: "You can't delete a workspace while impersonating its owner.",
    });
    expect(h.deleteWorkspaceFiles).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });
});
