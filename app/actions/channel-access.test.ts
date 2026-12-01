import { beforeEach, describe, expect, it, vi } from "vitest";

// Channel membership rules: guests only reach channels they belong to, and
// only channel managers (workspace OWNER/ADMIN or channel ADMIN) may grant the
// admin role or remove other people.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  createNotifications: vi.fn(),
  refreshWorkspace: vi.fn(),
  eq: vi.fn(),
  and: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
// Record the conditions the actions build; the real builders still run.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.and.mockImplementation(actual.and);
  return { ...actual, eq: h.eq, and: h.and };
});

import { channelMember } from "@/db/schema";
import {
  addChannelMember,
  deleteChannelMessage,
  getChannelDetails,
  getChannelMembers,
  getChannelMessages,
  getChannels,
  removeChannelMember,
  sendChannelMessage,
} from "@/app/actions/channel";
import { db } from "@/lib/db";
import { authz, channelRow, dbState } from "@/test/authz-mock";

const d = new Date("2026-01-01T00:00:00Z");

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.createNotifications.mockReset();
  h.refreshWorkspace.mockReset();
  h.eq.mockClear();
  h.and.mockClear();
  h.getSession.mockResolvedValue({
    user: { id: "u1", name: "Caller", email: "c@example.com" },
  });
});

// True when some `and(...)` call was built from exactly these `eq(column,
// value)` conditions (any order, nothing extra). Each `and` argument is
// matched back to the `eq` call that produced it.
// `extra` counts non-eq arguments (e.g. inArray) that are allowed besides them.
function builtAnd(pairs: [unknown, unknown][], extra = 0) {
  const eqOf = (cond: unknown) => {
    const i = h.eq.mock.results.findIndex((r) => r.value === cond);
    return i === -1 ? null : h.eq.mock.calls[i];
  };
  return h.and.mock.calls.some(
    (args: unknown[]) =>
      args.length === pairs.length + extra &&
      pairs.every(([col, val]) =>
        args.some((a) => {
          const c = eqOf(a);
          return c !== null && c[0] === col && c[1] === val;
        })
      )
  );
}

const callerChannelLookup = () =>
  builtAnd([
    [channelMember.channelId, "ch-A"],
    [channelMember.userId, "u1"],
  ]);

describe("getChannels", () => {
  it("guest lists only channels they belong to", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push(
      [
        { id: "ch-A", name: "a", createdAt: d },
        { id: "ch-B", name: "b", createdAt: d },
      ],
      [{ channelId: "ch-A" }]
    );

    expect(await getChannels("ws-1")).toEqual({
      channels: [{ id: "ch-A", name: "a", createdAt: d }],
    });
    // The membership lookup is the caller's own channel rows.
    expect(
      h.eq.mock.calls.some((c) => c[0] === channelMember.userId && c[1] === "u1")
    ).toBe(true);
  });

  it("member lists every channel with one query", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push([
      { id: "ch-A", name: "a", createdAt: d },
      { id: "ch-B", name: "b", createdAt: d },
    ]);

    expect(await getChannels("ws-1")).toEqual({
      channels: [
        { id: "ch-A", name: "a", createdAt: d },
        { id: "ch-B", name: "b", createdAt: d },
      ],
    });
    expect(db.select).toHaveBeenCalledTimes(1);
  });
});

describe("guest gate on channel reads and writes", () => {
  it("guest outside the channel cannot read messages", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      []
    );

    expect(await getChannelMessages("ws-1", "ch-A")).toEqual({
      error: "Channel not found",
    });
    expect(callerChannelLookup()).toBe(true);
  });

  it("guest member of the channel reads messages", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [{ role: "MEMBER" }],
      []
    );

    expect(await getChannelMessages("ws-1", "ch-A")).toEqual({
      messages: [],
      hasMore: false,
    });
  });

  it("guest outside the channel cannot read its details", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push([{ id: "ch-A", name: "a", createdAt: d }], []);

    expect(await getChannelDetails("ws-1", "ch-A")).toEqual({
      error: "Channel not found",
    });
    expect(callerChannelLookup()).toBe(true);
  });

  it("guest outside the channel cannot list its members", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      []
    );

    expect(await getChannelMembers("ws-1", "ch-A")).toEqual({
      error: "Channel not found",
    });
    expect(callerChannelLookup()).toBe(true);
  });

  it("guest outside the channel cannot send a message", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      []
    );

    expect(await sendChannelMessage("ws-1", "ch-A", "hi")).toEqual({
      error: "Channel not found",
    });
    expect(dbState.writes).toEqual([]);
    expect(callerChannelLookup()).toBe(true);
  });

  it("guest outside the channel cannot delete a message", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      []
    );

    expect(await deleteChannelMessage("ws-1", "ch-A", "msg-1")).toEqual({
      error: "Channel not found",
    });
    expect(dbState.writes).toEqual([]);
    expect(callerChannelLookup()).toBe(true);
  });
});

describe("sendChannelMessage mentions", () => {
  it("a mentioned guest outside the channel is not notified", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [
        { userId: "u2", role: "MEMBER" },
        { userId: "u3", role: "GUEST" },
      ],
      [], // u3 has no channel_member row in ch-A
      [{ name: "general" }]
    );

    await sendChannelMessage("ws-1", "ch-A", "hi", undefined, ["u2", "u3"]);

    expect(h.createNotifications).toHaveBeenCalledTimes(1);
    expect(h.createNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ recipientIds: ["u2"] })
    );
    // The guest lookup is bound to this channel (the one extra argument is
    // the inArray over the mentioned guest ids).
    expect(builtAnd([[channelMember.channelId, "ch-A"]], 1)).toBe(true);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a mentioned guest who is in the channel is notified", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [
        { userId: "u2", role: "MEMBER" },
        { userId: "u3", role: "GUEST" },
      ],
      [{ userId: "u3" }],
      [{ name: "general" }]
    );

    await sendChannelMessage("ws-1", "ch-A", "hi", undefined, ["u2", "u3"]);

    expect(h.createNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ recipientIds: ["u2", "u3"] })
    );
  });

  it("only outside guests mentioned: nobody is notified", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [{ userId: "u3", role: "GUEST" }],
      [],
      [{ name: "general" }]
    );

    await sendChannelMessage("ws-1", "ch-A", "hi", undefined, ["u3"]);

    expect(h.createNotifications).not.toHaveBeenCalled();
  });
});

describe("addChannelMember", () => {
  it("guest cannot add members", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push([{ id: "ch-A" }], [{ role: "ADMIN" }]);

    expect(await addChannelMember("ws-1", "ch-A", "u2")).toEqual({
      error: "Guests can't add channel members",
    });
    expect(dbState.writes).toEqual([]);
  });

  it("member adds a MEMBER without changing an existing role", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push([{ id: "ch-A" }], []);

    expect(await addChannelMember("ws-1", "ch-A", "u2")).toEqual({ ok: true });
    expect(dbState.writes).toHaveLength(1);
    const [write] = dbState.writes;
    expect(write.op).toBe("insert");
    expect(write.table).toBe(channelMember);
    expect(write.args).toContain("onConflictDoNothing");
    expect(dbState.writes.some((w) => w.op === "update")).toBe(false);
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("member cannot grant ADMIN (self-promotion)", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push([{ id: "ch-A" }], []);

    expect(await addChannelMember("ws-1", "ch-A", "u1", "ADMIN")).toEqual({
      error: "Only channel admins can grant the admin role",
    });
    expect(dbState.writes).toEqual([]);
    expect(callerChannelLookup()).toBe(true);
  });

  it("channel admin can grant ADMIN", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push([{ id: "ch-A" }], [{ role: "ADMIN" }]);

    expect(await addChannelMember("ws-1", "ch-A", "u2", "ADMIN")).toEqual({
      ok: true,
    });
    expect(dbState.writes).toHaveLength(1);
    const [write] = dbState.writes;
    expect(write.op).toBe("insert");
    expect(write.args).not.toContain("onConflictDoNothing");
    expect(write.args).toContainEqual(
      expect.objectContaining({ userId: "u2", role: "ADMIN" })
    );
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1");
    expect(callerChannelLookup()).toBe(true);
  });

  it("the manager lookup is the caller's row, not the target's", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push([{ id: "ch-A" }], []);

    expect(await addChannelMember("ws-1", "ch-A", "u2")).toEqual({ ok: true });
    expect(callerChannelLookup()).toBe(true);
    expect(
      builtAnd([
        [channelMember.channelId, "ch-A"],
        [channelMember.userId, "u2"],
      ])
    ).toBe(false);
  });

  it("workspace owner needs no channel lookup", async () => {
    authz.memberships = { "ws-1": "OWNER" };
    dbState.selectQueue.push([{ id: "ch-A" }]);

    expect(await addChannelMember("ws-1", "ch-A", "u2", "ADMIN")).toEqual({
      ok: true,
    });
    expect(db.select).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });
});

describe("removeChannelMember", () => {
  it("member cannot remove someone else", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      []
    );

    expect(await removeChannelMember("ws-1", "ch-A", "u2")).toEqual({
      error: "Only channel admins can remove members",
    });
    expect(dbState.writes).toEqual([]);
    expect(callerChannelLookup()).toBe(true);
  });

  it("anyone can leave", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push([
      channelRow({ workspaceId: "ws-1", channelId: "ch-A" }),
    ]);

    expect(await removeChannelMember("ws-1", "ch-A", "u1")).toEqual({
      ok: true,
    });
    expect(dbState.writes).toHaveLength(1);
    expect(dbState.writes[0].op).toBe("delete");
    expect(db.select).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("channel admin removes others", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [{ role: "ADMIN" }]
    );

    expect(await removeChannelMember("ws-1", "ch-A", "u2")).toEqual({
      ok: true,
    });
    expect(dbState.writes).toHaveLength(1);
    expect(dbState.writes[0].op).toBe("delete");
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });
});
