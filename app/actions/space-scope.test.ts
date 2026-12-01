import { beforeEach, describe, expect, it, vi } from "vitest";

// Project (space) actions must only act on a space that belongs to the
// workspace the caller is an admin of. u1 is OWNER of ws-1; space-V lives in
// ws-2 and space-A in ws-1. Passing ws-1 with space-V must not touch space-V.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  refreshWorkspace: vi.fn(),
  writeActivityLog: vi.fn(),
  createNotifications: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/trash", () => ({ deleteStorageForTasks: vi.fn() }));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import {
  addSpaceMember,
  archiveSpace,
  changeSpaceMemberPermission,
  removeSpaceMember,
  unarchiveSpace,
} from "@/app/actions/space";
import { getWorkspaceMembership } from "@/lib/permissions";
import { authz, dbState } from "@/test/authz-mock";

// Rows a pre-fix spaceRecipientUserIds would read: the space, then the
// workspace members, then explicit space members. With the guard in place
// none of them is read.
const recipientRows = () => [
  [{ isPrivate: false }],
  [{ userId: "u1", role: "OWNER" }],
  [],
];

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.getSession.mockReset();
  h.refreshWorkspace.mockReset();
  h.writeActivityLog.mockReset();
  h.createNotifications.mockReset();
  h.getSession.mockResolvedValue({
    user: { id: "u1", name: "Dana", email: "dana@x.io" },
  });
  authz.memberships = { "ws-1": "OWNER" };
  authz.spaces = { "space-V": "ws-2", "space-A": "ws-1" };
});

const refused = () => {
  expect(dbState.writes).toEqual([]);
  expect(h.createNotifications).not.toHaveBeenCalled();
};

describe("space actions bind the space to the caller's workspace", () => {
  it("addSpaceMember: OWNER of ws-1 cannot add anyone to ws-2's space", async () => {
    expect(
      await addSpaceMember("ws-1", "space-V", "u1", "FULL_ACCESS")
    ).toEqual({ error: "Project not found" });
    refused();
  });

  it("changeSpaceMemberPermission: cannot escalate own row in a foreign space", async () => {
    expect(
      await changeSpaceMemberPermission("ws-1", "space-V", "u1", "FULL_ACCESS")
    ).toEqual({ error: "Project not found" });
    refused();
  });

  it("removeSpaceMember: cannot remove members of a foreign space", async () => {
    expect(await removeSpaceMember("ws-1", "space-V", "u2")).toEqual({
      error: "Project not found",
    });
    refused();
  });

  it("archiveSpace: foreign space is refused before update and notify", async () => {
    dbState.selectQueue = recipientRows();
    expect(await archiveSpace("ws-1", "space-V")).toEqual({
      error: "Project not found",
    });
    refused();
  });

  it("unarchiveSpace: foreign space is refused before update and notify", async () => {
    dbState.selectQueue = recipientRows();
    expect(await unarchiveSpace("ws-1", "space-V")).toEqual({
      error: "Project not found",
    });
    refused();
  });

  it("changeSpaceMemberPermission: a target with no ACTIVE membership is refused", async () => {
    // The shared mock ignores userId, so answer per user here: u1 is the
    // OWNER, u-gone (a removed or pending guest) has no ACTIVE membership.
    vi.mocked(getWorkspaceMembership).mockImplementation(
      async (userId: string, workspaceId: string) =>
        (userId === "u1"
          ? { userId, workspaceId, role: "OWNER", status: "ACTIVE" }
          : null) as never
    );

    expect(
      await changeSpaceMemberPermission(
        "ws-1",
        "space-A",
        "u-gone",
        "FULL_ACCESS"
      )
    ).toEqual({ error: "User is not a workspace member" });
    refused();
  });

  it("addSpaceMember: own space still works", async () => {
    expect(
      await addSpaceMember("ws-1", "space-A", "u2", "EDIT")
    ).toEqual({ ok: true });
    expect(dbState.writes).toHaveLength(1);
    expect(dbState.writes[0].op).toBe("insert");
    expect(h.createNotifications).toHaveBeenCalledTimes(1);
  });
});
