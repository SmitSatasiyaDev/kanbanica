import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { session as sessionTable, user as userTable } from "@/db/schema";
import { AdminChangeError } from "@/lib/orbit/admin-change-guard";

const h = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  transactionMock: vi.fn(),
  auditMock: vi.fn(),
  updateMock: vi.fn(),
  deleteMock: vi.fn(),
  deleteWheres: [] as { table: unknown; condition: unknown }[],
  revalidatePathMock: vi.fn(),
  soleOwnedWorkspacesMock: vi.fn(),
  purgeUserMock: vi.fn(),
  guardMock: vi.fn(),
  setUserPasswordMock: vi.fn(),
  targetRows: [] as unknown[],
  // Makes the next delete of a session row fail.
  deleteFails: false,
}));

vi.mock("next/cache", () => ({ revalidatePath: h.revalidatePathMock }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: "admin-session" }),
}));
vi.mock("@/lib/auth", () => ({
  auth: { api: { setUserPassword: h.setUserPasswordMock } },
}));
vi.mock("@/lib/authz", () => ({ requireAdmin: h.requireAdminMock }));
vi.mock("@/lib/audit", () => ({ audit: h.auditMock }));
vi.mock("@/lib/user-deletion", () => ({
  purgeUser: h.purgeUserMock,
  soleOwnedWorkspaces: h.soleOwnedWorkspacesMock,
}));
vi.mock("@/lib/orbit/admin-change-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/orbit/admin-change-guard")>()),
  assertAdminChangeAllowed: h.guardMock,
}));

// Both `db` and the transaction handle expose the same update/delete spies, so
// the test holds whether the action runs the writes inside a transaction or not.
function makeWriter() {
  return {
    update: (table: unknown) => {
      h.updateMock(table);
      return {
        set: (values: unknown) => {
          h.updateMock(values);
          return { where: () => Promise.resolve(undefined) };
        },
      };
    },
    delete: (table: unknown) => {
      h.deleteMock(table);
      return {
        where: (condition: unknown) => {
          h.deleteWheres.push({ condition, table });
          return h.deleteFails
            ? Promise.reject(new Error("db down"))
            : Promise.resolve(undefined);
        },
      };
    },
  };
}

vi.mock("@/lib/db", () => ({
  db: {
    ...makeWriter(),
    select: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ["from", "where", "limit"]) {
        chain[m] = () => chain;
      }
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(h.targetRows).then(resolve);
      return chain;
    },
    transaction: h.transactionMock,
  },
}));

import { APIError } from "better-auth/api";
import {
  deleteUserAction,
  setUserPasswordAction,
  setUserRoleAction,
  toggleUserBanAction,
} from "@/app/actions/orbit-users";

function roleForm(userId: string, role: string) {
  const data = new FormData();
  data.set("userId", userId);
  data.set("role", role);
  return data;
}

function banForm(userId: string, banned: boolean) {
  const data = new FormData();
  data.set("userId", userId);
  data.set("banned", String(banned));
  return data;
}

function passwordForm(
  userId: string,
  newPassword: string,
  confirmPassword = newPassword
) {
  const data = new FormData();
  data.set("userId", userId);
  data.set("newPassword", newPassword);
  data.set("confirmPassword", confirmPassword);
  return data;
}

function sessionDeleteSql() {
  const found = h.deleteWheres.filter((d) => d.table === sessionTable);
  expect(found).toHaveLength(1);
  return new PgDialect().sqlToQuery(found[0].condition as SQL);
}

function expectNoWrites() {
  expect(h.updateMock).not.toHaveBeenCalled();
  expect(h.deleteMock).not.toHaveBeenCalled();
  expect(h.transactionMock).not.toHaveBeenCalled();
  expect(h.purgeUserMock).not.toHaveBeenCalled();
  expect(h.auditMock).not.toHaveBeenCalled();
  expect(h.revalidatePathMock).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  h.deleteWheres.length = 0;
  h.deleteFails = false;
  h.targetRows = [{ email: "target@example.com", id: "target1", image: null }];
  h.requireAdminMock.mockResolvedValue({
    user: { id: "admin1", email: "admin@example.com" },
  });
  h.guardMock.mockResolvedValue(undefined);
  h.setUserPasswordMock.mockResolvedValue({ status: true });
  h.soleOwnedWorkspacesMock.mockResolvedValue([]);
  h.purgeUserMock.mockResolvedValue(undefined);
  h.transactionMock.mockImplementation(
    async (callback: (tx: unknown) => Promise<void>) => {
      await callback(makeWriter());
    }
  );
});

describe("toggleUserBanAction", () => {
  it("revokes every session of the target user when banning", async () => {
    await toggleUserBanAction(banForm("target1", true));

    expect(h.updateMock).toHaveBeenCalledWith(userTable);
    expect(h.updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        banned: true,
        banReason: "Disabled by Orbit admin",
      })
    );
    expect(h.deleteMock).toHaveBeenCalledTimes(1);
    expect(h.deleteMock).toHaveBeenCalledWith(sessionTable);
    expect(h.auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "orbit.user_banned",
        entityId: "target1",
      })
    );
  });

  it("also revokes sessions the banned user opened as someone else", async () => {
    await toggleUserBanAction(banForm("target1", true));

    const { sql, params } = sessionDeleteSql();
    expect(sql).toContain('"user_id"');
    expect(sql).toContain('"impersonated_by"');
    expect(params).toEqual(["target1", "target1"]);
  });

  it("does not touch sessions when unbanning", async () => {
    await toggleUserBanAction(banForm("target1", false));

    expect(h.updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ banned: false, banReason: null })
    );
    expect(h.deleteMock).not.toHaveBeenCalled();
    expect(h.auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "orbit.user_unbanned" })
    );
  });

  it("is a no-op when an admin tries to ban themselves", async () => {
    const result = await toggleUserBanAction(banForm("admin1", true));

    expect(result.error).toBeTruthy();
    expectNoWrites();
  });

  it("checks the admin rules inside the transaction before writing", async () => {
    await toggleUserBanAction(banForm("target1", true));

    expect(h.guardMock).toHaveBeenCalledWith(expect.anything(), {
      actorId: "admin1",
      change: "ban",
      targetId: "target1",
    });
    expect(h.guardMock.mock.invocationCallOrder[0]).toBeLessThan(
      h.updateMock.mock.invocationCallOrder[0]
    );
  });

  it("a refused change writes nothing and reports the reason", async () => {
    h.guardMock.mockRejectedValue(
      new AdminChangeError("This is the last active admin.")
    );

    const result = await toggleUserBanAction(banForm("target1", true));

    expect(result).toEqual({ error: "This is the last active admin." });
    expect(h.updateMock).not.toHaveBeenCalled();
    expect(h.deleteMock).not.toHaveBeenCalled();
    expect(h.auditMock).not.toHaveBeenCalled();
    expect(h.revalidatePathMock).not.toHaveBeenCalled();
  });

  it("does not write when requireAdmin rejects", async () => {
    h.requireAdminMock.mockRejectedValue(new Error("redirect"));

    await expect(toggleUserBanAction(banForm("target1", true))).rejects.toThrow(
      "redirect"
    );
    expectNoWrites();
  });
});

describe("setUserRoleAction", () => {
  it("promotes a user and audits it", async () => {
    const result = await setUserRoleAction(roleForm("target1", "admin"));

    expect(result).toEqual({});
    expect(h.guardMock).toHaveBeenCalledWith(expect.anything(), {
      actorId: "admin1",
      change: "promote",
      targetId: "target1",
    });
    expect(h.updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ role: "admin" })
    );
    expect(h.auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "orbit.user_role_updated",
        entityId: "target1",
      })
    );
  });

  it("demotes inside the guard and ends the sessions the demoted user opened as someone else", async () => {
    await setUserRoleAction(roleForm("target1", "user"));

    expect(h.guardMock).toHaveBeenCalledWith(expect.anything(), {
      actorId: "admin1",
      change: "demote",
      targetId: "target1",
    });
    expect(h.updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ role: "user" })
    );
    const { sql, params } = sessionDeleteSql();
    expect(sql).toContain('"impersonated_by"');
    expect(sql).not.toContain('"user_id"');
    expect(params).toEqual(["target1"]);
  });

  it("self-demote is a no-op", async () => {
    const result = await setUserRoleAction(roleForm("admin1", "user"));

    expect(result.error).toBeTruthy();
    expectNoWrites();
  });

  it("an unknown role is refused without a write", async () => {
    const result = await setUserRoleAction(roleForm("target1", "owner"));

    expect(result.error).toBeTruthy();
    expectNoWrites();
  });

  it("a refused change (last admin, missing target) writes and audits nothing", async () => {
    h.guardMock.mockRejectedValue(new AdminChangeError("User not found."));

    const result = await setUserRoleAction(roleForm("ghost", "user"));

    expect(result).toEqual({ error: "User not found." });
    expect(h.updateMock).not.toHaveBeenCalled();
    expect(h.deleteMock).not.toHaveBeenCalled();
    expect(h.auditMock).not.toHaveBeenCalled();
    expect(h.revalidatePathMock).not.toHaveBeenCalled();
  });

  it("does not write when requireAdmin rejects", async () => {
    h.requireAdminMock.mockRejectedValue(new Error("redirect"));

    await expect(
      setUserRoleAction(roleForm("target1", "admin"))
    ).rejects.toThrow("redirect");
    expectNoWrites();
  });
});

describe("deleteUserAction", () => {
  it("deletes a user, passing the avatar key to purgeUser", async () => {
    h.targetRows = [
      { email: "target@example.com", id: "target1", image: "avatars/t/a.webp" },
    ];

    const result = await deleteUserAction("target1");

    expect(result).toEqual({});
    expect(h.purgeUserMock).toHaveBeenCalledWith(
      "target1",
      "avatars/t/a.webp",
      expect.objectContaining({ beforeDelete: expect.any(Function) })
    );
    expect(h.auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "orbit.user_deleted",
        entityId: "target1",
      })
    );
  });

  it("passes null when the user has no avatar", async () => {
    await deleteUserAction("target1");

    expect(h.purgeUserMock).toHaveBeenCalledWith(
      "target1",
      null,
      expect.anything()
    );
  });

  it("re-checks the admin rules inside purgeUser's transaction", async () => {
    await deleteUserAction("target1");

    const options = h.purgeUserMock.mock.calls[0][2] as {
      beforeDelete: (tx: unknown) => Promise<void>;
    };
    const tx = { marker: "tx" };
    await options.beforeDelete(tx);
    expect(h.guardMock).toHaveBeenLastCalledWith(tx, {
      actorId: "admin1",
      change: "delete",
      targetId: "target1",
    });
  });

  it("self-delete is refused", async () => {
    const result = await deleteUserAction("admin1");

    expect(result.error).toBeTruthy();
    expectNoWrites();
  });

  it("a missing user is refused with no audit row", async () => {
    h.targetRows = [];

    const result = await deleteUserAction("ghost");

    expect(result).toEqual({ error: "User not found." });
    expectNoWrites();
  });

  it("a sole workspace owner is refused: no purge, no audit", async () => {
    h.soleOwnedWorkspacesMock.mockResolvedValue(["w1"]);

    const result = await deleteUserAction("target1");

    expect(result.error).toContain("sole owner");
    expect(h.purgeUserMock).not.toHaveBeenCalled();
    expect(h.auditMock).not.toHaveBeenCalled();
    expect(h.revalidatePathMock).not.toHaveBeenCalled();
  });

  it("the last live admin is refused before anything is deleted", async () => {
    h.guardMock.mockRejectedValue(
      new AdminChangeError("This is the last active admin.")
    );

    const result = await deleteUserAction("target1");

    expect(result).toEqual({ error: "This is the last active admin." });
    expect(h.purgeUserMock).not.toHaveBeenCalled();
    expect(h.auditMock).not.toHaveBeenCalled();
  });

  it("a refusal raised inside the purge transaction is reported and not audited", async () => {
    h.purgeUserMock.mockRejectedValue(
      new AdminChangeError(
        "Your admin access ended. Reload the page to sign in again."
      )
    );

    const result = await deleteUserAction("target1");

    expect(result.error).toContain("admin access ended");
    expect(h.auditMock).not.toHaveBeenCalled();
    expect(h.revalidatePathMock).not.toHaveBeenCalled();
  });

  it("other purge failures still throw", async () => {
    h.purgeUserMock.mockRejectedValue(new Error("db down"));

    await expect(deleteUserAction("target1")).rejects.toThrow("db down");
    expect(h.auditMock).not.toHaveBeenCalled();
  });

  it("does not write when requireAdmin rejects", async () => {
    h.requireAdminMock.mockRejectedValue(new Error("redirect"));

    await expect(deleteUserAction("target1")).rejects.toThrow("redirect");
    expectNoWrites();
  });
});

describe("setUserPasswordAction", () => {
  const PASSWORD = "a-new-passphrase";

  beforeEach(() => {
    h.targetRows = [
      {
        banned: false,
        email: "target@example.com",
        id: "target1",
        role: "user",
      },
    ];
  });

  it("sets the password through Better Auth with the admin's own request headers", async () => {
    const result = await setUserPasswordAction(
      passwordForm("target1", PASSWORD)
    );

    expect(result).toEqual({});
    expect(h.setUserPasswordMock).toHaveBeenCalledTimes(1);
    const call = h.setUserPasswordMock.mock.calls[0][0] as {
      body: { newPassword: string; userId: string };
      headers: Headers;
    };
    expect(call.body).toEqual({ newPassword: PASSWORD, userId: "target1" });
    expect(call.headers.get("cookie")).toBe("admin-session");
  });

  it("ends the user's sessions, including ones they opened as someone else", async () => {
    await setUserPasswordAction(passwordForm("target1", PASSWORD));

    const { sql, params } = sessionDeleteSql();
    expect(sql).toContain('"user_id"');
    expect(sql).toContain('"impersonated_by"');
    expect(params).toEqual(["target1", "target1"]);
  });

  it("changes the password, audits it at once, then ends the sessions", async () => {
    await setUserPasswordAction(passwordForm("target1", PASSWORD));

    const [password] = h.setUserPasswordMock.mock.invocationCallOrder;
    const [audited] = h.auditMock.mock.invocationCallOrder;
    const [sessions] = h.deleteMock.mock.invocationCallOrder;
    expect(password).toBeLessThan(audited);
    expect(audited).toBeLessThan(sessions);
  });

  it("when the sessions cannot be ended, the password change is still audited and the admin is told to run it again", async () => {
    h.deleteFails = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await setUserPasswordAction(
      passwordForm("target1", PASSWORD)
    );

    expect(result).toEqual({
      error:
        "Password set, but their sessions could not be ended. Run it again.",
    });
    expect(h.auditMock).toHaveBeenCalledTimes(1);
    expect(h.revalidatePathMock).toHaveBeenCalledWith("/orbit/users", "layout");
  });

  it("running it again after a failed session delete works (the password change is idempotent)", async () => {
    h.deleteFails = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await setUserPasswordAction(passwordForm("target1", PASSWORD));

    h.deleteFails = false;
    const result = await setUserPasswordAction(
      passwordForm("target1", PASSWORD)
    );

    expect(result).toEqual({});
    expect(h.setUserPasswordMock).toHaveBeenCalledTimes(2);
  });

  it("refuses another admin: a forgotten admin password needs demote first, or Profile", async () => {
    h.targetRows = [
      {
        banned: false,
        email: "other-admin@example.com",
        id: "admin2",
        role: "admin",
      },
    ];

    const result = await setUserPasswordAction(
      passwordForm("admin2", PASSWORD)
    );

    expect(result).toEqual({
      error:
        "Admins can't have their password set from Orbit. Demote them first, or ask them to use Profile.",
    });
    expect(h.setUserPasswordMock).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it("audits orbit.user_password_set and never records the password", async () => {
    await setUserPasswordAction(passwordForm("target1", PASSWORD));

    expect(h.auditMock).toHaveBeenCalledTimes(1);
    const entry = h.auditMock.mock.calls[0][0] as Record<string, unknown>;
    expect(entry).toMatchObject({
      action: "orbit.user_password_set",
      actorEmail: "admin@example.com",
      actorId: "admin1",
      entityId: "target1",
      entityType: "user",
    });
    expect(JSON.stringify(entry)).not.toContain(PASSWORD);
    expect(h.revalidatePathMock).toHaveBeenCalledWith("/orbit/users", "layout");
  });

  it("checks the live admin first and writes nothing when that fails", async () => {
    h.requireAdminMock.mockRejectedValue(new Error("redirect"));

    await expect(
      setUserPasswordAction(passwordForm("target1", PASSWORD))
    ).rejects.toThrow("redirect");
    expect(h.setUserPasswordMock).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it("refuses your own account and points at Profile", async () => {
    const result = await setUserPasswordAction(
      passwordForm("admin1", PASSWORD)
    );

    expect(result.error).toMatch(/profile/iu);
    expect(h.setUserPasswordMock).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it("refuses a user that does not exist", async () => {
    h.targetRows = [];

    const result = await setUserPasswordAction(passwordForm("ghost", PASSWORD));

    expect(result).toEqual({ error: "User not found." });
    expect(h.setUserPasswordMock).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it("refuses a banned user", async () => {
    h.targetRows = [
      { banned: true, email: "target@example.com", id: "target1" },
    ];

    const result = await setUserPasswordAction(
      passwordForm("target1", PASSWORD)
    );

    expect(result.error).toMatch(/banned/iu);
    expect(h.setUserPasswordMock).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it.each([
    ["too short", "short12", "short12", /at least 8/u],
    ["too long", "x".repeat(129), "x".repeat(129), /at most 128/u],
    ["not matching its confirmation", PASSWORD, `${PASSWORD}!`, /match/u],
    ["empty", "", "", /at least 8/u],
  ])("refuses a password that is %s", async (_label, a, b, message) => {
    const result = await setUserPasswordAction(passwordForm("target1", a, b));

    expect(result.error).toMatch(message);
    expect(h.setUserPasswordMock).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it("accepts exactly 8 and exactly 128 characters", async () => {
    expect(
      await setUserPasswordAction(passwordForm("target1", "x".repeat(8)))
    ).toEqual({});
    expect(
      await setUserPasswordAction(passwordForm("target1", "y".repeat(128)))
    ).toEqual({});
  });

  it("reports Better Auth's refusal and ends no session and writes no audit row", async () => {
    h.setUserPasswordMock.mockRejectedValue(
      new APIError("FORBIDDEN", { message: "You are not allowed to do this." })
    );

    const result = await setUserPasswordAction(
      passwordForm("target1", PASSWORD)
    );

    expect(result).toEqual({ error: "You are not allowed to do this." });
    expect(h.deleteMock).not.toHaveBeenCalled();
    expect(h.auditMock).not.toHaveBeenCalled();
    expect(h.revalidatePathMock).not.toHaveBeenCalled();
  });

  it("lets an unexpected failure through instead of hiding it", async () => {
    h.setUserPasswordMock.mockRejectedValue(new Error("db down"));

    await expect(
      setUserPasswordAction(passwordForm("target1", PASSWORD))
    ).rejects.toThrow("db down");
    expect(h.auditMock).not.toHaveBeenCalled();
  });
});

describe("Orbit user actions revalidate the whole users tree", () => {
  it("ban refreshes the list and the detail page", async () => {
    await toggleUserBanAction(banForm("target1", true));
    expect(h.revalidatePathMock).toHaveBeenCalledWith("/orbit/users", "layout");
  });

  it("role change refreshes the list and the detail page", async () => {
    await setUserRoleAction(roleForm("target1", "admin"));
    expect(h.revalidatePathMock).toHaveBeenCalledWith("/orbit/users", "layout");
  });

  it("delete refreshes the list and the detail page", async () => {
    const result = await deleteUserAction("target1");
    expect(result).toEqual({});
    expect(h.revalidatePathMock).toHaveBeenCalledWith("/orbit/users", "layout");
  });
});
