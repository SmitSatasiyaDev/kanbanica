import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  refresh: vi.fn(),
  eq: vi.fn(),
  selectQueue: [] as unknown[][],
  update: vi.fn(),
  del: vi.fn(),
  updateReturning: [] as unknown[][],
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/permissions", () => ({ getWorkspaceMembership: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: h.refresh }));
vi.mock("@/lib/email", () => ({ enqueueEmail: vi.fn() }));
vi.mock("@/lib/email/templates/workspace-invite", () => ({
  workspaceInviteTemplate: vi.fn(),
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
vi.mock("@/lib/profile-name", () => ({ userHasDisplayName: vi.fn() }));

// Record eq() calls: the shared DB mock ignores WHERE, so the email the
// pending lookup is built with can only be asserted through the builder.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  return { ...actual, eq: h.eq };
});

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "where", "orderBy", "innerJoin", "leftJoin"]) {
    chain[m] = () => chain;
  }
  chain.limit = () => Promise.resolve(rows);
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    update: vi.fn(() => ({
      set: (v: unknown) => {
        h.update(v);
        return {
          where: () => ({
            returning: () => Promise.resolve(h.updateReturning.shift() ?? []),
          }),
        };
      },
    })),
    delete: vi.fn(() => ({
      where: () => {
        h.del();
        return Promise.resolve();
      },
    })),
  },
}));

import { user, workspaceMember } from "@/db/schema";
import { db } from "@/lib/db";
import { acceptInvite, activatePendingInvites } from "@/app/actions/workspace";

const FUTURE = new Date(Date.now() + 86_400_000);
const invite = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  workspaceId: "w1",
  userId: null,
  email: "invited@x.io",
  role: "MEMBER",
  status: "INVITED",
  invitedBy: "inviter1",
  inviteToken: "tok",
  inviteExpiresAt: FUTURE,
  ...over,
});

beforeEach(() => {
  h.selectQueue.length = 0;
  h.updateReturning.length = 0;
  h.update.mockReset();
  h.del.mockReset();
  h.refresh.mockReset();
  h.eq.mockClear();
  vi.mocked(db.select).mockClear();
  h.getSession.mockReset().mockResolvedValue({
    user: { id: "u1", email: "invited@x.io", name: "N" },
  });
});

describe("activatePendingInvites — only a verified email auto-accepts", () => {
  it("unverified email activates nothing and writes nothing", async () => {
    h.selectQueue.push([{ email: "invited@x.io", emailVerified: false }]);
    expect(await activatePendingInvites()).toEqual({ activated: 0 });
    expect(h.update).not.toHaveBeenCalled();
    expect(h.del).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("a missing user row activates nothing", async () => {
    h.selectQueue.push([]);
    expect(await activatePendingInvites()).toEqual({ activated: 0 });
    expect(h.update).not.toHaveBeenCalled();
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("verified email activates a pending invite without calling refreshWorkspace", async () => {
    h.selectQueue.push(
      [{ email: "invited@x.io", emailVerified: true }],
      [invite()],
      [],
      [{ name: "Test" }]
    );
    h.updateReturning.push([{ id: "m1" }]);
    expect(await activatePendingInvites()).toEqual({ activated: 1 });
    expect(h.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ACTIVE", userId: "u1" })
    );
    // Runs during the /post-auth render, where revalidatePath is illegal.
    expect(h.refresh).not.toHaveBeenCalled();
    // The user read is bound to the caller's own id.
    expect(h.eq).toHaveBeenCalledWith(user.id, "u1");
  });

  it("uses the fresh DB email, not the cached session email", async () => {
    h.getSession.mockResolvedValue({
      user: { id: "u1", email: "old@x.io", name: "N" },
    });
    h.selectQueue.push(
      [{ email: "Invited@X.io", emailVerified: true }],
      []
    );
    await activatePendingInvites();
    expect(h.eq).toHaveBeenCalledWith(workspaceMember.email, "invited@x.io");
    expect(h.eq).not.toHaveBeenCalledWith(workspaceMember.email, "old@x.io");
  });

  it("expired invite is still skipped", async () => {
    h.selectQueue.push(
      [{ email: "invited@x.io", emailVerified: true }],
      [invite({ inviteExpiresAt: new Date(Date.now() - 1000) })]
    );
    expect(await activatePendingInvites()).toEqual({ activated: 0 });
    expect(h.update).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
  });
});

describe("acceptInvite — the token stays the proof for unverified accounts", () => {
  it("accepts with the token and refreshes the invite's workspace", async () => {
    h.selectQueue.push([invite()], [{ name: "Test" }]);
    h.updateReturning.push([{ id: "m1" }]);
    expect(await acceptInvite("tok")).toEqual({ workspaceId: "w1" });
    expect(h.update).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", status: "ACTIVE" })
    );
    expect(h.refresh).toHaveBeenCalledWith("w1");
  });

  it("does not refresh when the update loses the race", async () => {
    // updateReturning empty: guarded update matched nothing; re-check finds
    // the invite taken by someone else.
    h.selectQueue.push([invite()], [invite({ status: "ACTIVE", userId: "other" })]);
    expect(await acceptInvite("tok")).toMatchObject({ code: "used" });
    expect(h.refresh).not.toHaveBeenCalled();
  });
});
