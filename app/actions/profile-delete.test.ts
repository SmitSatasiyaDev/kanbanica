import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assertNotLastAdminAccount: vi.fn(),
  audit: vi.fn(),
  purgeUser: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  requireSession: vi.fn(),
  soleOwnedWorkspaces: vi.fn(),
  userRow: { current: undefined as unknown },
}));

vi.mock("@/lib/orbit/admin-change-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/orbit/admin-change-guard")>()),
  assertNotLastAdminAccount: mocks.assertNotLastAdminAccount,
}));
vi.mock("@/lib/authz", () => ({ requireSession: mocks.requireSession }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/user-deletion", () => ({
  purgeUser: mocks.purgeUser,
  soleOwnedWorkspaces: mocks.soleOwnedWorkspaces,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/due-date", () => ({ isValidTimeZone: () => true }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (mocks.userRow.current ? [mocks.userRow.current] : []),
        }),
      }),
    }),
  },
}));

import { deleteAccountAction } from "@/app/actions/profile";
import { AdminChangeError } from "@/lib/orbit/admin-change-guard";

const MIN = 60 * 1000;
const STALE_ERROR =
  "For your security, sign in again before deleting your account. Your last sign-in was more than 10 minutes ago.";
const IMPERSONATION_ERROR = "You can't delete an account while impersonating it.";

function form(email: string) {
  const fd = new FormData();
  fd.set("confirmEmail", email);
  return fd;
}

function setSession(
  createdAt: Date | string,
  impersonatedBy: string | null = null
) {
  mocks.requireSession.mockResolvedValue({
    session: { createdAt, impersonatedBy, token: "t1" },
    user: { email: "a@b.co", id: "u1" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userRow.current = { email: "a@b.co", id: "u1", image: null };
  mocks.soleOwnedWorkspaces.mockResolvedValue([]);
  mocks.assertNotLastAdminAccount.mockResolvedValue(undefined);
  mocks.purgeUser.mockResolvedValue(undefined);
});

describe("deleteAccountAction last-admin rule", () => {
  const LAST_ADMIN = "You are the only active admin. Make another user an admin before deleting your account.";

  it("re-checks under the lock inside purgeUser's transaction", async () => {
    setSession(new Date(Date.now() - 2 * MIN));
    await expect(deleteAccountAction({}, form("a@b.co"))).rejects.toThrow(
      "NEXT_REDIRECT:/login"
    );
    const options = mocks.purgeUser.mock.calls[0][2] as {
      beforeDelete: (tx: unknown) => Promise<void>;
    };
    const tx = { marker: "tx" };
    await options.beforeDelete(tx);
    expect(mocks.assertNotLastAdminAccount).toHaveBeenLastCalledWith(tx, "u1");
  });

  it("the only live admin is refused before anything is deleted or audited", async () => {
    setSession(new Date(Date.now() - 2 * MIN));
    mocks.assertNotLastAdminAccount.mockRejectedValue(
      new AdminChangeError(LAST_ADMIN)
    );

    const res = await deleteAccountAction({}, form("a@b.co"));

    expect(res).toEqual({ error: LAST_ADMIN });
    expect(mocks.purgeUser).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("a refusal raised inside the purge transaction is reported and not audited", async () => {
    setSession(new Date(Date.now() - 2 * MIN));
    mocks.purgeUser.mockRejectedValue(new AdminChangeError(LAST_ADMIN));

    const res = await deleteAccountAction({}, form("a@b.co"));

    expect(res).toEqual({ error: LAST_ADMIN });
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("other purge failures still throw", async () => {
    setSession(new Date(Date.now() - 2 * MIN));
    mocks.purgeUser.mockRejectedValue(new Error("db down"));

    await expect(deleteAccountAction({}, form("a@b.co"))).rejects.toThrow(
      "db down"
    );
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("audits only after the purge succeeded", async () => {
    setSession(new Date(Date.now() - 2 * MIN));
    await expect(deleteAccountAction({}, form("a@b.co"))).rejects.toThrow(
      "NEXT_REDIRECT:/login"
    );
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.purgeUser.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.audit.mock.invocationCallOrder[0]
    );
  });
});

describe("deleteAccountAction recent sign-in", () => {
  it("stale session asks to sign in again and deletes nothing", async () => {
    setSession(new Date(Date.now() - 11 * MIN));
    const res = await deleteAccountAction({}, form("a@b.co"));
    expect(res).toEqual({ error: STALE_ERROR, reauthRequired: true });
    expect(mocks.purgeUser).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("fresh session deletes", async () => {
    setSession(new Date(Date.now() - 2 * MIN));
    await expect(deleteAccountAction({}, form("a@b.co"))).rejects.toThrow(
      "NEXT_REDIRECT:/login"
    );
    expect(mocks.purgeUser).toHaveBeenCalledWith(
      "u1",
      null,
      expect.objectContaining({ beforeDelete: expect.any(Function) })
    );
  });

  it("fresh session from the cookie cache (ISO string) deletes", async () => {
    setSession(new Date(Date.now() - 2 * MIN).toISOString());
    await expect(deleteAccountAction({}, form("a@b.co"))).rejects.toThrow(
      "NEXT_REDIRECT:/login"
    );
    expect(mocks.purgeUser).toHaveBeenCalledWith(
      "u1",
      null,
      expect.objectContaining({ beforeDelete: expect.any(Function) })
    );
  });

  it("stale ISO string session is refused", async () => {
    setSession(new Date(Date.now() - 11 * MIN).toISOString());
    const res = await deleteAccountAction({}, form("a@b.co"));
    expect(res.reauthRequired).toBe(true);
    expect(mocks.purgeUser).not.toHaveBeenCalled();
  });

  it("impersonated session is refused", async () => {
    setSession(new Date(Date.now() - 1 * MIN), "admin1");
    const res = await deleteAccountAction({}, form("a@b.co"));
    expect(res).toEqual({ error: IMPERSONATION_ERROR });
    expect(mocks.purgeUser).not.toHaveBeenCalled();
  });

  it("wrong email keeps the existing message", async () => {
    setSession(new Date(Date.now() - 2 * MIN));
    const res = await deleteAccountAction({}, form("other@b.co"));
    expect(res).toEqual({
      error: "Type your email address to confirm deletion.",
    });
    expect(mocks.purgeUser).not.toHaveBeenCalled();
  });

  it("sole owner keeps the existing message even when fresh", async () => {
    setSession(new Date(Date.now() - 2 * MIN));
    mocks.soleOwnedWorkspaces.mockResolvedValue([{ id: "w1" }]);
    const res = await deleteAccountAction({}, form("a@b.co"));
    expect(res.error).toMatch(/sole owner/);
    expect(res.reauthRequired).toBeUndefined();
    expect(mocks.purgeUser).not.toHaveBeenCalled();
  });
});
