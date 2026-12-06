import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Channel actions must derive the channel's workspace from the channel row and
// refuse a channel id that belongs to another workspace than the one the
// caller is a member of.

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

import { channelMessageAttachment, workspaceMember } from "@/db/schema";
import {
  deleteChannelMessage,
  getChannelMembers,
  getChannelMessages,
  removeChannelMember,
  sendChannelMessage,
} from "@/app/actions/channel";
import { db } from "@/lib/db";
import { authz, channelRow, dbState } from "@/test/authz-mock";

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.createNotifications.mockReset();
  h.refreshWorkspace.mockReset();
  h.eq.mockClear();
  h.and.mockClear();
  h.getSession.mockResolvedValue({
    user: { id: "u1", name: "Attacker", email: "a@example.com" },
  });
  authz.memberships = { "ws-1": "OWNER" };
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

describe("channel ids are bound to the caller's workspace", () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["getChannelMembers", () => getChannelMembers("ws-1", "ch-V")],
    ["getChannelMessages", () => getChannelMessages("ws-1", "ch-V")],
    ["removeChannelMember", () => removeChannelMember("ws-1", "ch-V", "u2")],
    ["sendChannelMessage", () => sendChannelMessage("ws-1", "ch-V", "hi")],
    [
      "deleteChannelMessage",
      () => deleteChannelMessage("ws-1", "ch-V", "msg-V"),
    ],
  ];

  it.each(calls)(
    "%s: a channel of another workspace is refused",
    async (_name, call) => {
      dbState.selectQueue.push([channelRow()]);

      expect(await call()).toEqual({ error: "Channel not found" });

      expect(dbState.writes).toEqual([]);
      expect(h.createNotifications).not.toHaveBeenCalled();
      expect(db.select).toHaveBeenCalledTimes(1);
    }
  );

  it("sendChannelMessage: a channel that does not exist is refused", async () => {
    dbState.selectQueue.push([]);

    expect(await sendChannelMessage("ws-1", "ch-none", "hi")).toEqual({
      error: "Channel not found",
    });
    expect(dbState.writes).toEqual([]);
  });

  it("sendChannelMessage: cannot link another user's or an already-sent attachment", async () => {
    dbState.selectQueue.push([
      channelRow({ workspaceId: "ws-1", channelId: "ch-A" }),
    ]);

    const res = await sendChannelMessage("ws-1", "ch-A", "hi", ["att-V"]);

    expect(res).toHaveProperty("messageId");
    const link = dbState.writes.find(
      (w) => w.op === "update" && w.table === channelMessageAttachment
    );
    expect(link).toBeDefined();
    // Only the caller's own, still-unsent uploads of this workspace: the id
    // filter, the uploader, message_id IS NULL and the workspace key prefix.
    const where = link?.args[link.args.indexOf("where") + 1];
    const query = new PgDialect().sqlToQuery(where as SQL);
    expect(query.sql).toContain('"channel_message_attachment"."id" in ($1)');
    expect(query.sql).toContain(
      '"channel_message_attachment"."uploaded_by" = $2'
    );
    expect(query.sql).toContain(
      '"channel_message_attachment"."message_id" is null'
    );
    expect(query.sql).toContain(
      '"channel_message_attachment"."file_url" like $3'
    );
    expect(query.params).toEqual(["att-V", "u1", "channels/ws-1/%"]);
  });

  it("sendChannelMessage: mentions of non-members are dropped", async () => {
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [] // no ACTIVE workspace members among the mentioned ids
    );

    const res = await sendChannelMessage("ws-1", "ch-A", "hi @v", undefined, [
      "user-V",
    ]);

    expect(res).toHaveProperty("messageId");
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("sendChannelMessage: only ACTIVE members of the workspace are notified", async () => {
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [{ userId: "u2" }],
      [{ name: "general" }]
    );

    await sendChannelMessage("ws-1", "ch-A", "hi", undefined, ["u2", "user-V"]);

    expect(h.createNotifications).toHaveBeenCalledTimes(1);
    expect(h.createNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ recipientIds: ["u2"], workspaceId: "ws-1" })
    );
    // The mention lookup is limited to ACTIVE members of this workspace (the
    // one extra argument is the inArray over the mentioned user ids).
    expect(
      builtAnd(
        [
          [workspaceMember.workspaceId, "ws-1"],
          [workspaceMember.status, "ACTIVE"],
        ],
        1
      )
    ).toBe(true);
  });
});
