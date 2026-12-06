import { eq, inArray, like, or, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  channel,
  channelMessage,
  channelMessageAttachment,
  user,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { db, dbClient } from "@/lib/db";

// A channel upload is saved with no message, linked when the message is sent,
// read back with it, and deleted file-first. The mocked unit tests cannot show
// that the migrated column really accepts NULL, that the foreign key still
// refuses a bogus id, that a deleted message's file is refused, or how the
// sweep's FOR UPDATE SKIP LOCKED behaves. This runs the real upload route, the
// channel actions, the file-access check, the sweep and the workspace file
// helper on a real Postgres with the migrations applied.
// Off by default: set CHANNEL_ATTACHMENT_PG_TEST=1 and DATABASE_URL to a
// scratch database. It writes rows under the "cap-" id prefix (and the
// "channels/cap-ws..." keys) and deletes them afterwards. Its sweeps are
// limited to its own rows, so other data in that database is left alone.
const enabled =
  process.env.CHANNEL_ATTACHMENT_PG_TEST === "1" &&
  Boolean(process.env.DATABASE_URL);

const h = vi.hoisted(() => ({
  sessionUserId: "cap-u1",
  upload: vi.fn(async (..._args: unknown[]) => undefined),
  remove: vi.fn(async (_key: string) => undefined),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: { id: h.sessionUserId, name: "Uploader", email: "u@x.io" },
      }),
    },
  },
}));
vi.mock("@/lib/storage", () => ({
  storage: { upload: h.upload, delete: h.remove },
}));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: vi.fn(async () => undefined),
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(async () => undefined),
}));

import {
  deleteChannel,
  deleteChannelMessage,
  getChannelMessages,
  sendChannelMessage,
} from "@/app/actions/channel";
import { POST } from "@/app/api/channel-attachments/route";
import { sweepChannelAttachments } from "@/lib/channel-attachment-sweep";
import { canReadStoredFile } from "@/lib/file-access";
import { deleteWorkspaceFiles } from "@/lib/workspace-storage";

const OLD = new Date(Date.now() - 48 * 60 * 60 * 1000);

async function cleanup() {
  await db
    .delete(channelMessageAttachment)
    .where(
      or(
        like(channelMessageAttachment.id, "cap-%"),
        like(channelMessageAttachment.fileUrl, "channels/cap-ws%")
      )
    );
  await db
    .delete(workspace)
    .where(inArray(workspace.id, ["cap-ws", "cap-ws2"]));
  await db.delete(user).where(inArray(user.id, ["cap-u1", "cap-u2"]));
}

function uploadRequest(fileName: string) {
  const form = new FormData();
  form.set("file", new File(["x"], fileName, { type: "text/plain" }));
  form.set("workspaceId", "cap-ws");
  return new NextRequest("http://localhost/api/channel-attachments", {
    method: "POST",
    body: form,
  });
}

function unsent(
  id: string,
  over: Partial<typeof channelMessageAttachment.$inferInsert> = {}
) {
  return {
    id,
    messageId: null,
    uploadedBy: "cap-u1",
    fileName: "f.txt",
    fileUrl: `channels/cap-ws/${id}.txt`,
    fileSize: 1,
    mimeType: "text/plain",
    ...over,
  };
}

const own = (ids: string[]) => inArray(channelMessageAttachment.id, ids);

async function rowIds(ids: string[]) {
  const rows = await db
    .select({ id: channelMessageAttachment.id })
    .from(channelMessageAttachment)
    .where(own(ids));
  return rows.map((r) => r.id);
}

describe.skipIf(!enabled)("channel attachments on a real Postgres", () => {
  beforeAll(async () => {
    await cleanup();
    await db.insert(user).values([
      { id: "cap-u1", email: "cap-u1@x.io", name: "One" },
      { id: "cap-u2", email: "cap-u2@x.io", name: "Two" },
    ]);
    await db.insert(workspace).values([
      { id: "cap-ws", name: "WS", slug: "cap-ws", createdBy: "cap-u1" },
      { id: "cap-ws2", name: "WS2", slug: "cap-ws2", createdBy: "cap-u1" },
    ]);
    await db.insert(workspaceMember).values({
      id: "cap-m1",
      workspaceId: "cap-ws",
      userId: "cap-u1",
      role: "OWNER",
      status: "ACTIVE",
    });
    await db.insert(channel).values({
      id: "cap-ch",
      workspaceId: "cap-ws",
      name: "general",
      createdBy: "cap-u1",
    });
  });

  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  beforeEach(() => {
    h.sessionUserId = "cap-u1";
    h.upload.mockReset();
    h.upload.mockResolvedValue(undefined);
    h.remove.mockReset();
    h.remove.mockResolvedValue(undefined);
  });

  it("saves an unsent upload, links it on send, reads it back, and sweeps stale ones", async () => {
    // 1. The upload route saves a row with no message.
    const res = await POST(uploadRequest("notes.txt"));
    expect(res.status).toBe(200);
    const uploaded = (await res.json()) as { id: string };
    const [saved] = await db
      .select()
      .from(channelMessageAttachment)
      .where(eq(channelMessageAttachment.id, uploaded.id));
    expect(saved.messageId).toBeNull();
    expect(saved.fileUrl).toMatch(/^channels\/cap-ws\//);

    // Rows that must not be linked: another user's, another workspace's key.
    await db
      .insert(channelMessageAttachment)
      .values([
        unsent("cap-other-user", { uploadedBy: "cap-u2" }),
        unsent("cap-other-ws", { fileUrl: "channels/cap-ws2/x.txt" }),
      ]);

    // 2. Sending links only the caller's own unsent upload of this workspace.
    const sent = await sendChannelMessage("cap-ws", "cap-ch", "hello", [
      uploaded.id,
      "cap-other-user",
      "cap-other-ws",
    ]);
    expect(sent).toHaveProperty("messageId");
    const messageId = (sent as { messageId: string }).messageId;
    const rows = await db
      .select({
        id: channelMessageAttachment.id,
        messageId: channelMessageAttachment.messageId,
      })
      .from(channelMessageAttachment)
      .where(own([uploaded.id, "cap-other-user", "cap-other-ws"]));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.messageId]));
    expect(byId[uploaded.id]).toBe(messageId);
    expect(byId["cap-other-user"]).toBeNull();
    expect(byId["cap-other-ws"]).toBeNull();

    // 3. A read shows the attachment on the message.
    const read = await getChannelMessages("cap-ws", "cap-ch");
    expect("messages" in read).toBe(true);
    const message = (
      read as { messages: { id: string; attachments: { id: string }[] }[] }
    ).messages.find((m) => m.id === messageId);
    expect(message?.attachments.map((a) => a.id)).toEqual([uploaded.id]);

    // 4. The foreign key still refuses a message id that does not exist.
    await expect(
      db
        .insert(channelMessageAttachment)
        .values(unsent("cap-bogus", { messageId: "no-such-message" }))
    ).rejects.toThrow();

    // 5. The sweep deletes a stale unsent upload and keeps a young one and a
    // sent one, however old.
    await db
      .insert(channelMessageAttachment)
      .values([unsent("cap-stale", { createdAt: OLD }), unsent("cap-young")]);
    await db
      .update(channelMessageAttachment)
      .set({ createdAt: OLD })
      .where(eq(channelMessageAttachment.id, uploaded.id));
    const mine = [uploaded.id, "cap-stale", "cap-young"];

    await sweepChannelAttachments({ where: own(mine) });

    const left = await rowIds(mine);
    expect(left).not.toContain("cap-stale");
    expect(left).toContain("cap-young");
    expect(left).toContain(uploaded.id);
    expect(h.remove).toHaveBeenCalledWith("channels/cap-ws/cap-stale.txt");
  });

  it("refuses an empty message whose upload is gone, and leaves no message behind", async () => {
    const before = await db
      .select({ id: channelMessage.id })
      .from(channelMessage)
      .where(eq(channelMessage.channelId, "cap-ch"));

    const res = await sendChannelMessage("cap-ws", "cap-ch", "  ", [
      "cap-no-such-upload",
    ]);

    expect(res).toEqual({
      error: "The attachments are no longer available. Upload them again.",
    });
    const after = await db
      .select({ id: channelMessage.id })
      .from(channelMessage)
      .where(eq(channelMessage.channelId, "cap-ch"));
    // The transaction rolled the empty message back.
    expect(after.length).toBe(before.length);
  });

  it("deleting a message hides its file at once, and the sweep retries a failed delete", async () => {
    await db.insert(channelMessageAttachment).values(unsent("cap-del"));
    const sent = await sendChannelMessage("cap-ws", "cap-ch", "to delete", [
      "cap-del",
    ]);
    const messageId = (sent as { messageId: string }).messageId;
    const key = "channels/cap-ws/cap-del.txt";
    expect(await canReadStoredFile("cap-u1", key)).toBe(true);

    // The file cannot be deleted: the row stays, but nobody can read the file
    // and the message shows no attachment.
    h.remove.mockRejectedValue(new Error("storage down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await deleteChannelMessage("cap-ws", "cap-ch", messageId)).toEqual({
      ok: true,
    });
    expect(await rowIds(["cap-del"])).toEqual(["cap-del"]);
    expect(await canReadStoredFile("cap-u1", key)).toBe(false);
    const read = await getChannelMessages("cap-ws", "cap-ch");
    const shown = (
      read as { messages: { id: string; attachments: unknown[] }[] }
    ).messages.find((m) => m.id === messageId);
    expect(shown?.attachments).toEqual([]);

    // Storage works again: the sweep finds the kept row and removes the file
    // first, then the row.
    h.remove.mockReset();
    h.remove.mockResolvedValue(undefined);
    await sweepChannelAttachments({ where: own(["cap-del"]) });
    expect(h.remove).toHaveBeenCalledWith(key);
    expect(await rowIds(["cap-del"])).toEqual([]);
  });

  it("deleting a message removes its files and rows when storage works", async () => {
    await db.insert(channelMessageAttachment).values(unsent("cap-del2"));
    const sent = await sendChannelMessage("cap-ws", "cap-ch", "to delete", [
      "cap-del2",
    ]);

    await deleteChannelMessage(
      "cap-ws",
      "cap-ch",
      (sent as { messageId: string }).messageId
    );

    expect(h.remove).toHaveBeenCalledWith("channels/cap-ws/cap-del2.txt");
    expect(await rowIds(["cap-del2"])).toEqual([]);
  });

  it("the sweep skips a row another transaction holds, then takes it once released", async () => {
    await db
      .insert(channelMessageAttachment)
      .values(unsent("cap-locked", { createdAt: OLD }));
    const key = "channels/cap-ws/cap-locked.txt";

    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked: () => void = () => undefined;
    const lockTaken = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = db.transaction(async (tx) => {
      await tx.execute(
        sql`select 1 from channel_message_attachment where id = 'cap-locked' for update`
      );
      locked();
      await held;
    });
    await lockTaken;

    const during = await sweepChannelAttachments({
      where: own(["cap-locked"]),
    });

    expect(during).toEqual({ found: 0, removed: 0, kept: 0 });
    expect(h.remove).not.toHaveBeenCalledWith(key);
    expect(await rowIds(["cap-locked"])).toEqual(["cap-locked"]);

    release();
    await holder;
    const after = await sweepChannelAttachments({
      where: own(["cap-locked"]),
    });

    expect(after.removed).toBe(1);
    expect(h.remove).toHaveBeenCalledWith(key);
    expect(await rowIds(["cap-locked"])).toEqual([]);
  });

  it("refuses the 21st unsent upload of a person with 429", async () => {
    await db.insert(workspaceMember).values({
      id: "cap-m2",
      workspaceId: "cap-ws",
      userId: "cap-u2",
      role: "MEMBER",
      status: "ACTIVE",
    });
    await db
      .insert(channelMessageAttachment)
      .values(
        Array.from({ length: 20 }, (_, i) =>
          unsent(`cap-many-${i}`, { uploadedBy: "cap-u2" })
        )
      );
    h.sessionUserId = "cap-u2";

    const res = await POST(uploadRequest("one-too-many.txt"));

    expect(res.status).toBe(429);
    expect(h.upload).not.toHaveBeenCalled();
    // Someone else is not affected by it.
    h.sessionUserId = "cap-u1";
    expect((await POST(uploadRequest("fine.txt"))).status).toBe(200);
  });

  it("deleting a channel removes its files first and keeps everything when one fails", async () => {
    await db.insert(channel).values({
      id: "cap-ch2",
      workspaceId: "cap-ws",
      name: "doomed",
      createdBy: "cap-u1",
    });
    await db
      .insert(channelMessageAttachment)
      .values([unsent("cap-c1"), unsent("cap-c2")]);
    await sendChannelMessage("cap-ws", "cap-ch2", "files", [
      "cap-c1",
      "cap-c2",
    ]);

    // One of the two files cannot be deleted: the channel stays, and so does
    // the row of the file that failed.
    h.remove.mockImplementation(async (key: string) => {
      if (key.includes("cap-c2")) {
        throw new Error("storage down");
      }
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await deleteChannel("cap-ws", "cap-ch2")).toEqual({
      error: "Some files could not be deleted. Try again.",
    });
    const stillThere = await db
      .select({ id: channel.id })
      .from(channel)
      .where(eq(channel.id, "cap-ch2"));
    expect(stillThere).toHaveLength(1);
    expect(await rowIds(["cap-c1", "cap-c2"])).toEqual(["cap-c2"]);

    // Retry with working storage: files, rows, then the channel.
    h.remove.mockReset();
    h.remove.mockResolvedValue(undefined);
    expect(await deleteChannel("cap-ws", "cap-ch2")).toEqual({ ok: true });
    expect(h.remove).toHaveBeenCalledWith("channels/cap-ws/cap-c2.txt");
    const gone = await db
      .select({ id: channel.id })
      .from(channel)
      .where(eq(channel.id, "cap-ch2"));
    expect(gone).toHaveLength(0);
  });

  it("deleteWorkspaceFiles finds sent files, unsent uploads and nothing of another workspace", async () => {
    await db.insert(channelMessageAttachment).values([
      unsent("cap-ws-sent"),
      unsent("cap-ws-unsent"),
      unsent("cap-ws-other", {
        fileUrl: "channels/cap-ws2/cap-ws-other.txt",
      }),
    ]);
    await sendChannelMessage("cap-ws", "cap-ch", "x", ["cap-ws-sent"]);
    h.remove.mockClear();

    const result = await deleteWorkspaceFiles("cap-ws");

    const keys = h.remove.mock.calls.map((c) => c[0]);
    expect(keys).toContain("channels/cap-ws/cap-ws-sent.txt");
    expect(keys).toContain("channels/cap-ws/cap-ws-unsent.txt");
    expect(keys).not.toContain("channels/cap-ws2/cap-ws-other.txt");
    expect(result.failed).toBe(0);
  });
});
