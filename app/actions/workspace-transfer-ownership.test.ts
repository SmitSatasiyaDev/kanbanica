import { beforeEach, describe, expect, it, vi } from "vitest";

// transferOwnership must tie the target member row to the workspace being
// transferred: a member row of another workspace, or a not-yet-active invite,
// must never become OWNER. The db mock hands back queued rows without reading
// the `where`, so the guards are proven by recording the conditions built.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  refresh: vi.fn(),
  eq: vi.fn(),
  and: vi.fn(),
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
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
// Record the conditions the action builds; the real builders still run.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.and.mockImplementation(actual.and);
  return { ...actual, eq: h.eq, and: h.and };
});

import { workspaceMember } from "@/db/schema";
import { transferOwnership } from "@/app/actions/workspace";
import { db } from "@/lib/db";
import { requireMemberCapacity } from "@/lib/workspace-limits";
import { authz, dbState } from "@/test/authz-mock";

const input = {
  workspaceId: "ws-1",
  targetMemberId: "wm-V",
  confirmName: "W1",
};

// True when some `and(...)` call was built from exactly these `eq(column,
// value)` conditions (any order, nothing extra). Each `and` argument is
// matched back to the `eq` call that produced it.
function builtAnd(pairs: [unknown, unknown][]) {
  const eqOf = (cond: unknown) => {
    const i = h.eq.mock.results.findIndex((r) => r.value === cond);
    return i === -1 ? null : h.eq.mock.calls[i];
  };
  return h.and.mock.calls.some(
    (args: unknown[]) =>
      args.length === pairs.length &&
      pairs.every(([col, val]) =>
        args.some((a) => {
          const c = eqOf(a);
          return c !== null && c[0] === col && c[1] === val;
        })
      )
  );
}

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.refresh.mockReset();
  h.eq.mockClear();
  h.and.mockClear();
  vi.mocked(requireMemberCapacity).mockReset();
  vi.mocked(requireMemberCapacity).mockResolvedValue(null);
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "OWNER" };
});

describe("transferOwnership", () => {
  it("looks the target up by id, in this workspace, ACTIVE only", async () => {
    dbState.selectQueue.push([{ name: "W1" }], []);

    expect(await transferOwnership(input)).toEqual({
      error: "Member not found",
    });

    expect(
      builtAnd([
        [workspaceMember.id, "wm-V"],
        [workspaceMember.workspaceId, "ws-1"],
        [workspaceMember.status, "ACTIVE"],
      ])
    ).toBe(true);
    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("a target that is not an ACTIVE member of this workspace is refused", async () => {
    // Another workspace's row or a pending invite matches nothing in the lookup.
    dbState.selectQueue.push([{ name: "W1" }], []);

    expect(await transferOwnership(input)).toEqual({
      error: "Member not found",
    });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("an ACTIVE member of the same workspace works, scoped to the workspace", async () => {
    dbState.selectQueue.push(
      [{ name: "W1" }],
      [{ id: "wm-V" }],
      [{ id: "wm-owner" }]
    );

    expect(await transferOwnership(input)).toEqual({ ok: true });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    const updates = dbState.writes.filter((w) => w.op === "update");
    expect(updates).toHaveLength(2);
    // The promotion of the target is limited to this workspace (the pre-check
    // select has three conditions, so a two-condition and() is the update).
    expect(
      builtAnd([
        [workspaceMember.id, "wm-V"],
        [workspaceMember.workspaceId, "ws-1"],
      ])
    ).toBe(true);
  });

  it("the owner cannot transfer ownership to themselves", async () => {
    dbState.selectQueue.push(
      [{ name: "W1" }],
      [{ id: "wm-owner" }],
      [{ id: "wm-owner" }]
    );

    expect(
      await transferOwnership({ ...input, targetMemberId: "wm-owner" })
    ).toEqual({ error: "You are already the owner" });

    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("a guest target takes a member seat first", async () => {
    dbState.selectQueue.push(
      [{ name: "W1" }],
      [{ id: "wm-V", role: "GUEST" }],
      [{ id: "wm-owner" }]
    );

    expect(await transferOwnership(input)).toEqual({ ok: true });

    expect(requireMemberCapacity).toHaveBeenCalledWith(
      expect.anything(),
      "ws-1",
      "members",
      1
    );
    const gateOrder = vi.mocked(requireMemberCapacity).mock
      .invocationCallOrder[0];
    const firstUpdateOrder = vi.mocked(db.update).mock.invocationCallOrder[0];
    expect(gateOrder).toBeLessThan(firstUpdateOrder);
  });

  it("a full member bucket refuses a guest target and writes nothing", async () => {
    const full = { error: "full", code: "MEMBER_LIMIT_REACHED" as const };
    vi.mocked(requireMemberCapacity).mockResolvedValue(full);
    dbState.selectQueue.push(
      [{ name: "W1" }],
      [{ id: "wm-V", role: "GUEST" }],
      [{ id: "wm-owner" }]
    );

    expect(await transferOwnership(input)).toEqual(full);

    expect(dbState.writes).toEqual([]);
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("a member target does not touch the seat gate", async () => {
    dbState.selectQueue.push(
      [{ name: "W1" }],
      [{ id: "wm-V", role: "MEMBER" }],
      [{ id: "wm-owner" }]
    );

    expect(await transferOwnership(input)).toEqual({ ok: true });

    expect(requireMemberCapacity).not.toHaveBeenCalled();
  });

  it("a successful transfer refreshes the workspace", async () => {
    dbState.selectQueue.push(
      [{ name: "W1" }],
      [{ id: "wm-V", role: "MEMBER" }],
      [{ id: "wm-owner" }]
    );

    await transferOwnership(input);

    expect(h.refresh).toHaveBeenCalledWith("ws-1");
  });
});
