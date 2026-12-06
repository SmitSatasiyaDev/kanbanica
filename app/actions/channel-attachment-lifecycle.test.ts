import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A channel attachment's file must go before its row (the DB cascade never
// touches storage and the row is the only holder of the key). Deleting a
// message or a channel therefore deletes the files first through
// deleteAttachmentFiles, and a file that fails keeps its row.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  createNotifications: vi.fn(),
  refreshWorkspace: vi.fn(),
  deleteAttachmentFiles: vi.fn(),
  inArray: vi.fn(),
  order: [] as string[],
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/storage-cleanup", () => ({
  deleteAttachmentFiles: h.deleteAttachmentFiles,
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
// Record the id lists the actions filter by; the real builder still runs.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.inArray.mockImplementation(actual.inArray);
  return { ...actual, inArray: h.inArray };
});

import { channel, channelMessage, channelMessageAttachment } from "@/db/schema";
import {
  deleteChannel,
  deleteChannelMessage,
  getChannelMessages,
  sendChannelMessage,
} from "@/app/actions/channel";
import { db } from "@/lib/db";
import { authz, channelRow, dbState } from "@/test/authz-mock";

const FILES_FAILED = { error: "Some files could not be deleted. Try again." };

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.order.length = 0;
  h.createNotifications.mockReset();
  h.refreshWorkspace.mockReset();
  h.inArray.mockClear();
  h.deleteAttachmentFiles.mockReset();
  h.deleteAttachmentFiles.mockImplementation(async (rows: { id: string }[]) => {
    h.order.push("files");
    return rows.map((r) => r.id);
  });
  h.getSession.mockResolvedValue({
    user: { id: "u1", name: "Sender", email: "s@example.com" },
  });
  authz.memberships = { "ws-1": "MEMBER" };
});

const writesOn = (op: string, table: unknown) =>
  dbState.writes.filter((w) => w.op === op && w.table === table);

describe("deleteChannelMessage: its files go first", () => {
  const ATTACHMENTS = [
    { id: "a1", fileUrl: "channels/ws-1/a1.png" },
    { id: "a2", fileUrl: "channels/ws-1/a2.txt" },
  ];

  function queueMessage(attachments = ATTACHMENTS) {
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [{ senderId: "u1" }],
      attachments
    );
  }

  it("deletes the files, then the rows whose file is gone, and marks the message deleted", async () => {
    queueMessage();

    expect(await deleteChannelMessage("ws-1", "ch-A", "m1")).toEqual({
      ok: true,
    });

    expect(h.deleteAttachmentFiles).toHaveBeenCalledWith(ATTACHMENTS);
    expect(writesOn("update", channelMessage)).toHaveLength(1);
    const rows = writesOn("delete", channelMessageAttachment);
    expect(rows).toHaveLength(1);
    const where = rows[0].args[rows[0].args.indexOf("where") + 1];
    expect(new PgDialect().sqlToQuery(where as SQL).params).toEqual([
      "a1",
      "a2",
    ]);
  });

  it("keeps the row of a file that could not be deleted", async () => {
    queueMessage();
    h.deleteAttachmentFiles.mockResolvedValue(["a2"]);

    const res = await deleteChannelMessage("ws-1", "ch-A", "m1");

    expect(res).toEqual({ ok: true });
    const rows = writesOn("delete", channelMessageAttachment);
    const where = rows[0].args[rows[0].args.indexOf("where") + 1];
    expect(new PgDialect().sqlToQuery(where as SQL).params).toEqual(["a2"]);
  });

  it("deletes no row when no file could be deleted (the sweep retries them)", async () => {
    queueMessage();
    h.deleteAttachmentFiles.mockResolvedValue([]);

    expect(await deleteChannelMessage("ws-1", "ch-A", "m1")).toEqual({
      ok: true,
    });
    expect(writesOn("delete", channelMessageAttachment)).toEqual([]);
    expect(writesOn("update", channelMessage)).toHaveLength(1);
  });

  it("does not touch storage for a message without files", async () => {
    queueMessage([]);

    await deleteChannelMessage("ws-1", "ch-A", "m1");

    expect(h.deleteAttachmentFiles).not.toHaveBeenCalled();
    expect(writesOn("delete", channelMessageAttachment)).toEqual([]);
  });

  it("selects only the files of that message", async () => {
    queueMessage();

    await deleteChannelMessage("ws-1", "ch-A", "m1");

    // The mock feeds rows from a queue and never evaluates the clause, so the
    // clause itself is rendered: without it every attachment file in storage
    // would be deleted.
    const files = dbState.selectLog[2];
    expect(files.table).toBe(channelMessageAttachment);
    const where = new PgDialect().sqlToQuery(files.where as SQL);
    expect(where.sql).toBe('"channel_message_attachment"."message_id" = $1');
    expect(where.params).toEqual(["m1"]);
  });

  it("still refuses to delete someone else's message", async () => {
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [{ senderId: "u2" }]
    );

    expect(await deleteChannelMessage("ws-1", "ch-A", "m1")).toEqual({
      error: "You can only delete your own messages",
    });
    expect(h.deleteAttachmentFiles).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });
});

describe("getChannelMessages: a deleted message shows no attachments", () => {
  const message = (id: string, isDeleted: boolean) => ({
    id,
    senderId: "u2",
    senderName: "Two",
    senderEmail: "two@example.com",
    senderImage: null,
    content: isDeleted ? "" : "hi",
    isDeleted,
    createdAt: new Date("2026-12-06T10:00:00Z"),
  });

  it("does not read attachments when every message is deleted", async () => {
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [message("m1", true)]
    );

    const res = await getChannelMessages("ws-1", "ch-A");

    expect(res).toMatchObject({ messages: [{ id: "m1", attachments: [] }] });
    // channel lookup + messages; no third select for attachments
    expect(db.select).toHaveBeenCalledTimes(2);
  });

  it("asks for the attachments of the live messages only", async () => {
    dbState.selectQueue.push(
      [channelRow({ workspaceId: "ws-1", channelId: "ch-A" })],
      [message("m-live", false), message("m-gone", true)],
      [
        {
          id: "a1",
          messageId: "m-live",
          fileName: "f.txt",
          fileUrl: "channels/ws-1/f.txt",
          fileSize: 1,
          mimeType: "text/plain",
        },
      ]
    );

    const res = await getChannelMessages("ws-1", "ch-A");

    expect(h.inArray).toHaveBeenCalledWith(channelMessageAttachment.messageId, [
      "m-live",
    ]);
    const messages = (
      res as { messages: { id: string; attachments: unknown[] }[] }
    ).messages;
    expect(messages.find((m) => m.id === "m-live")?.attachments).toHaveLength(
      1
    );
    expect(messages.find((m) => m.id === "m-gone")?.attachments).toEqual([]);
  });
});

describe("deleteChannel: the files go before the channel", () => {
  const KEYS = [
    { id: "a1", fileUrl: "channels/ws-1/a1.png" },
    { id: "a2", fileUrl: "channels/ws-1/a2.png" },
  ];

  function queueChannel(files = KEYS) {
    authz.memberships = { "ws-1": "OWNER" };
    dbState.selectQueue.push(files);
  }

  it("deletes the files, their rows, then the channel", async () => {
    queueChannel();

    expect(await deleteChannel("ws-1", "ch-A")).toEqual({ ok: true });

    expect(h.deleteAttachmentFiles).toHaveBeenCalledWith(KEYS);
    const ops = dbState.writes.map(
      (w) => `${w.op}:${w.table === channel ? "channel" : "attachment"}`
    );
    expect(ops).toEqual(["delete:attachment", "delete:channel"]);
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("refuses and keeps the channel when a file cannot be deleted", async () => {
    queueChannel();
    h.deleteAttachmentFiles.mockResolvedValue(["a1"]);

    expect(await deleteChannel("ws-1", "ch-A")).toEqual(FILES_FAILED);

    // The row of the file that did go is removed; the failed one stays so a
    // retry finds its key. The channel itself is untouched.
    expect(writesOn("delete", channel)).toEqual([]);
    const rows = writesOn("delete", channelMessageAttachment);
    const where = rows[0].args[rows[0].args.indexOf("where") + 1];
    expect(new PgDialect().sqlToQuery(where as SQL).params).toEqual(["a1"]);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("deletes no row and no channel when no file could be deleted", async () => {
    queueChannel();
    h.deleteAttachmentFiles.mockResolvedValue([]);

    expect(await deleteChannel("ws-1", "ch-A")).toEqual(FILES_FAILED);
    expect(dbState.writes).toEqual([]);
  });

  it("selects only the files of that channel in that workspace", async () => {
    queueChannel();

    await deleteChannel("ws-1", "ch-A");

    // Rendered because the mock ignores the clause: dropping it would delete
    // every channel attachment file in storage.
    const files = dbState.selectLog[0];
    expect(files.table).toBe(channelMessageAttachment);
    const where = new PgDialect().sqlToQuery(files.where as SQL);
    expect(where.sql).toBe(
      '("channel"."id" = $1 and "channel"."workspace_id" = $2)'
    );
    expect(where.params).toEqual(["ch-A", "ws-1"]);
  });

  it("deletes a channel with no files straight away", async () => {
    queueChannel([]);

    expect(await deleteChannel("ws-1", "ch-A")).toEqual({ ok: true });
    expect(h.deleteAttachmentFiles).not.toHaveBeenCalled();
    expect(writesOn("delete", channel)).toHaveLength(1);
  });

  it("still refuses someone who is not a channel admin", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    dbState.selectQueue.push([{ role: "MEMBER" }]);

    expect(await deleteChannel("ws-1", "ch-A")).toEqual({
      error: "Only channel admins can delete channels",
    });
    expect(h.deleteAttachmentFiles).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });
});

describe("sendChannelMessage: linking uploads", () => {
  // The shared db mock's returning() always resolves empty, so a link that
  // finds a row needs its own update chain.
  function linkResolves(rows: { id: string }[]) {
    const chain: Record<string, unknown> = {};
    chain.set = () => chain;
    chain.where = () => chain;
    chain.returning = () => Promise.resolve(rows);
    vi.mocked(db.update).mockReturnValueOnce(chain as never);
  }

  beforeEach(() => {
    dbState.selectQueue.push([
      channelRow({ workspaceId: "ws-1", channelId: "ch-A" }),
    ]);
  });

  it("posts an attachment-only message when an upload was linked", async () => {
    linkResolves([{ id: "att-1" }]);

    const res = await sendChannelMessage("ws-1", "ch-A", "", ["att-1"]);

    expect(res).toHaveProperty("messageId");
  });

  it("refuses an empty message when no upload could be linked", async () => {
    // returning() resolves empty: the upload was swept, someone else's, or sent.
    const res = await sendChannelMessage("ws-1", "ch-A", "  ", ["att-gone"]);

    expect(res).toEqual({
      error: "The attachments are no longer available. Upload them again.",
    });
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("still posts the text when no upload could be linked", async () => {
    const res = await sendChannelMessage("ws-1", "ch-A", "hello", ["att-gone"]);

    expect(res).toHaveProperty("messageId");
  });

  it("inserts the message and links the uploads in one transaction", async () => {
    linkResolves([{ id: "att-1" }]);

    await sendChannelMessage("ws-1", "ch-A", "hi", ["att-1"]);

    expect(db.transaction).toHaveBeenCalledTimes(1);
  });
});
