import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// removeMember must drop the user's project and channel memberships in this
// workspace along with the workspace row, and tell other clients. The db mock
// hands back queued rows without reading the `where`, so the scoping is proven
// by recording the conditions the action builds.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  refresh: vi.fn(),
  and: vi.fn(),
  eq: vi.fn(),
  inArray: vi.fn(),
  isNull: vi.fn(),
  isNotNull: vi.fn(),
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
  h.and.mockImplementation(actual.and);
  h.eq.mockImplementation(actual.eq);
  h.inArray.mockImplementation(actual.inArray);
  h.isNull.mockImplementation(actual.isNull);
  h.isNotNull.mockImplementation(actual.isNotNull);
  return {
    ...actual,
    and: h.and,
    eq: h.eq,
    inArray: h.inArray,
    isNull: h.isNull,
    isNotNull: h.isNotNull,
  };
});

import { getTableName, type Table } from "drizzle-orm";
import {
  apiToken,
  channel,
  channelMember,
  space,
  spaceMember,
  taskAgentAssignee,
} from "@/db/schema";
import { removeMember } from "@/app/actions/workspace";
import { db } from "@/lib/db";
import { authz, dbState } from "@/test/authz-mock";

const input = { workspaceId: "ws-1", memberId: "wm-T" };

const eqCalled = (col: unknown, val: unknown) =>
  h.eq.mock.calls.some((c: unknown[]) => c[0] === col && c[1] === val);
const inArrayCalled = (col: unknown, vals: unknown[]) =>
  h.inArray.mock.calls.some(
    (c: unknown[]) =>
      c[0] === col && JSON.stringify(c[1]) === JSON.stringify(vals)
  );

// True when some `and(...)` call was built from exactly `eq(userCol, userId)`
// and `inArray(idCol, ids)`, so swapping `and` for `or` in a cleanup delete
// (which would wipe every row of the user, or every row in those ids) fails.
function builtUserAndIds(
  userCol: unknown,
  userId: string,
  idCol: unknown,
  ids: string[]
) {
  const callFor = (fn: typeof h.eq, cond: unknown) => {
    const i = fn.mock.results.findIndex((r) => r.value === cond);
    return i === -1 ? null : fn.mock.calls[i];
  };
  return h.and.mock.calls.some((args: unknown[]) => {
    if (args.length !== 2) {
      return false;
    }
    const user = args.map((a) => callFor(h.eq, a)).find(Boolean);
    const scope = args.map((a) => callFor(h.inArray, a)).find(Boolean);
    return (
      user?.[0] === userCol &&
      user?.[1] === userId &&
      scope?.[0] === idCol &&
      JSON.stringify(scope?.[1]) === JSON.stringify(ids)
    );
  });
}

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.refresh.mockReset();
  h.and.mockClear();
  h.eq.mockClear();
  h.inArray.mockClear();
  h.isNull.mockClear();
  h.isNotNull.mockClear();
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "OWNER" };
});

describe("removeMember", () => {
  it("removing a member deletes their project and channel rows in this workspace only", async () => {
    dbState.selectQueue.push(
      [{ role: "MEMBER", userId: "u-T" }],
      [{ id: "s1" }, { id: "s2" }],
      [{ id: "c1" }],
      [{ name: "W1" }]
    );

    expect(await removeMember(input)).toEqual({ ok: true });

    expect(dbState.writes.map((w) => [w.op, getTableName(w.table as Table)])).toEqual([
      ["delete", "workspace_member"],
      ["delete", "space_member"],
      ["delete", "channel_member"],
      ["update", "api_token"],
      ["update", "task_agent_assignee"],
    ]);
    expect(eqCalled(space.workspaceId, "ws-1")).toBe(true);
    expect(eqCalled(channel.workspaceId, "ws-1")).toBe(true);
    expect(eqCalled(spaceMember.userId, "u-T")).toBe(true);
    expect(eqCalled(channelMember.userId, "u-T")).toBe(true);
    expect(inArrayCalled(spaceMember.spaceId, ["s1", "s2"])).toBe(true);
    expect(inArrayCalled(channelMember.channelId, ["c1"])).toBe(true);
    expect(
      builtUserAndIds(spaceMember.userId, "u-T", spaceMember.spaceId, [
        "s1",
        "s2",
      ])
    ).toBe(true);
    expect(
      builtUserAndIds(channelMember.userId, "u-T", channelMember.channelId, [
        "c1",
      ])
    ).toBe(true);
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(h.refresh).toHaveBeenCalledWith("ws-1");
  });

  it("no projects or channels: only the membership row is deleted", async () => {
    dbState.selectQueue.push(
      [{ role: "MEMBER", userId: "u-T" }],
      [],
      [],
      [{ name: "W1" }]
    );

    expect(await removeMember(input)).toEqual({ ok: true });

    expect(dbState.writes.map((w) => [w.op, getTableName(w.table as Table)])).toEqual([
      ["delete", "workspace_member"],
      ["update", "api_token"],
      ["update", "task_agent_assignee"],
    ]);
  });

  it("ends the 'working now' claims of the removed user's agents in this workspace, in the same transaction", async () => {
    dbState.selectQueue.push(
      [{ role: "MEMBER", userId: "u-T" }],
      [{ id: "s1" }],
      [{ id: "c1" }],
      [{ name: "W1" }]
    );

    expect(await removeMember(input)).toEqual({ ok: true });

    const clear = dbState.writes.find((w) => w.table === taskAgentAssignee);
    expect(clear?.op).toBe("update");
    // The assignment rows stay: only the working state goes.
    expect(clear?.args[clear.args.indexOf("set") + 1]).toMatchObject({
      workingSince: null,
      note: null,
      updatedAt: expect.any(Date),
    });
    const where = clear?.args[clear.args.indexOf("where") + 1];
    const q = new PgDialect().sqlToQuery(
      where as Parameters<PgDialect["sqlToQuery"]>[0]
    );
    // Only this workspace's claims, only ones that are working, only agents the
    // removed user owns (sessions and named agents alike).
    expect(q.sql).toContain('"task_agent_assignee"."workspace_id" = $');
    expect(q.sql).toContain('"working_since" is not null');
    expect(q.sql).toContain(
      '"agent_id" in (select "id" from "agent" where "agent"."owner_user_id" = $'
    );
    expect(q.params).toEqual(["ws-1", "u-T"]);
    expect(db.transaction).toHaveBeenCalledTimes(1);
    // The refresh after the transaction reaches open Agents pages.
    expect(h.refresh).toHaveBeenCalledWith("ws-1");
  });

  it("revokes the removed user's agent tokens for this workspace in the same transaction", async () => {
    dbState.selectQueue.push(
      [{ role: "MEMBER", userId: "u-T" }],
      [{ id: "s1" }],
      [{ id: "c1" }],
      [{ name: "W1" }]
    );

    expect(await removeMember(input)).toEqual({ ok: true });

    const revoke = dbState.writes.find((w) => w.table === apiToken);
    expect(revoke?.op).toBe("update");
    const set = revoke?.args[revoke.args.indexOf("set") + 1] as Record<
      string,
      unknown
    >;
    expect(set.revokedAt).toBeInstanceOf(Date);
    expect(set.updatedAt).toBeInstanceOf(Date);
    // Scoped to this user's agent tokens in this workspace that are still live.
    expect(eqCalled(apiToken.userId, "u-T")).toBe(true);
    expect(eqCalled(apiToken.workspaceId, "ws-1")).toBe(true);
    expect(
      h.isNotNull.mock.calls.some((c: unknown[]) => c[0] === apiToken.agentId)
    ).toBe(true);
    expect(
      h.isNull.mock.calls.some((c: unknown[]) => c[0] === apiToken.revokedAt)
    ).toBe(true);
    expect(
      h.and.mock.calls.some(
        (args: unknown[]) =>
          args.length === 4 &&
          args.some(
            (a) =>
              h.eq.mock.results.some((r) => r.value === a) &&
              h.eq.mock.calls[
                h.eq.mock.results.findIndex((r) => r.value === a)
              ][0] === apiToken.userId
          ) &&
          args.some((a) =>
            h.isNotNull.mock.results.some((r) => r.value === a)
          ) &&
          args.some((a) => h.isNull.mock.results.some((r) => r.value === a))
      )
    ).toBe(true);
    // Same transaction as the membership delete.
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(dbState.writes.map((w) => w.op)).toEqual([
      "delete",
      "delete",
      "delete",
      "update",
      "update",
    ]);
  });

  it("an invite row without a user deletes no project rows", async () => {
    dbState.selectQueue.push([{ role: "MEMBER", userId: null }]);

    expect(await removeMember(input)).toEqual({ ok: true });

    expect(dbState.writes.map((w) => [w.op, getTableName(w.table as Table)])).toEqual([
      ["delete", "workspace_member"],
    ]);
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("the owner cannot be removed", async () => {
    dbState.selectQueue.push([{ role: "OWNER", userId: "u-T" }]);

    expect(await removeMember(input)).toEqual({
      error: "Cannot remove the owner",
    });

    expect(dbState.writes).toEqual([]);
    expect(h.refresh).not.toHaveBeenCalled();
  });
});
