import { beforeEach, describe, expect, it, vi } from "vitest";
import { session as sessionTable, user as userTable } from "@/db/schema";

const { requireAdminMock, transactionMock, auditMock, updateMock, deleteMock } =
  vi.hoisted(() => ({
    requireAdminMock: vi.fn(),
    transactionMock: vi.fn(),
    auditMock: vi.fn(),
    updateMock: vi.fn(),
    deleteMock: vi.fn(),
  }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/authz", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/lib/audit", () => ({ audit: auditMock }));
vi.mock("@/lib/user-deletion", () => ({
  purgeUser: vi.fn(),
  soleOwnedWorkspaces: vi.fn(),
}));

// Both `db` and the transaction handle expose the same update/delete spies, so
// the test holds whether the action runs the writes inside a transaction or not.
function makeWriter() {
  return {
    update: (table: unknown) => {
      updateMock(table);
      return {
        set: (values: unknown) => {
          updateMock(values);
          return { where: () => Promise.resolve(undefined) };
        },
      };
    },
    delete: (table: unknown) => {
      deleteMock(table);
      return { where: () => Promise.resolve(undefined) };
    },
  };
}

vi.mock("@/lib/db", () => ({
  db: {
    ...makeWriter(),
    transaction: transactionMock,
  },
}));

import { toggleUserBanAction } from "@/app/actions/orbit-users";

function form(userId: string, banned: boolean) {
  const data = new FormData();
  data.set("userId", userId);
  data.set("banned", String(banned));
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({
    user: { id: "admin1", email: "admin@example.com" },
  });
  transactionMock.mockImplementation(
    async (callback: (tx: unknown) => Promise<void>) => {
      await callback(makeWriter());
    }
  );
});

describe("toggleUserBanAction", () => {
  it("revokes every session of the target user when banning", async () => {
    await toggleUserBanAction(form("target1", true));

    expect(updateMock).toHaveBeenCalledWith(userTable);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        banned: true,
        banReason: "Disabled by Orbit admin",
      })
    );
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(deleteMock).toHaveBeenCalledWith(sessionTable);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "orbit.user_banned",
        entityId: "target1",
      })
    );
  });

  it("does not touch sessions when unbanning", async () => {
    await toggleUserBanAction(form("target1", false));

    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ banned: false, banReason: null })
    );
    expect(deleteMock).not.toHaveBeenCalled();
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "orbit.user_unbanned" })
    );
  });

  it("is a no-op when an admin tries to ban themselves", async () => {
    await toggleUserBanAction(form("admin1", true));

    expect(updateMock).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
    expect(transactionMock).not.toHaveBeenCalled();
    expect(auditMock).not.toHaveBeenCalled();
  });
});
