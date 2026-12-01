import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  purgeUser: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  requireSession: vi.fn(),
  soleOwnedWorkspaces: vi.fn(),
  userRow: { current: undefined as unknown },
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
    expect(mocks.purgeUser).toHaveBeenCalledWith("u1", null);
  });

  it("fresh session from the cookie cache (ISO string) deletes", async () => {
    setSession(new Date(Date.now() - 2 * MIN).toISOString());
    await expect(deleteAccountAction({}, form("a@b.co"))).rejects.toThrow(
      "NEXT_REDIRECT:/login"
    );
    expect(mocks.purgeUser).toHaveBeenCalledWith("u1", null);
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
