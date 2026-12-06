import { eq, inArray, like } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  channel,
  channelMessageAttachment,
  user,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { db, dbClient } from "@/lib/db";

// A channel upload is saved with no message, linked when the message is sent,
// and read back with it. The mocked unit tests cannot show that the migrated
// column really accepts NULL and that the foreign key still refuses a bogus id.
// This runs the real upload route, sendChannelMessage, getChannelMessages and
// the sweep on a real Postgres with the migrations applied.
// Off by default: set CHANNEL_ATTACHMENT_PG_TEST=1 and DATABASE_URL to a
// scratch database. It writes rows under the "cap-" id prefix and deletes them
// afterwards.
const enabled =
  process.env.CHANNEL_ATTACHMENT_PG_TEST === "1" &&
  Boolean(process.env.DATABASE_URL);

const h = vi.hoisted(() => ({
  sessionUserId: "cap-u1",
  upload: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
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

import { getChannelMessages, sendChannelMessage } from "@/app/actions/channel";
import { POST } from "@/app/api/channel-attachments/route";
import { sweepUnsentChannelAttachments } from "@/lib/unsent-channel-attachments";

async function cleanup() {
  await db
    .delete(channelMessageAttachment)
    .where(like(channelMessageAttachment.id, "cap-%"));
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

describe.skipIf(!enabled)("channel attachments on a real Postgres", () => {
  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  it("saves an unsent upload, links it on send, reads it back, and sweeps stale ones", async () => {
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
      .where(
        inArray(channelMessageAttachment.id, [
          uploaded.id,
          "cap-other-user",
          "cap-other-ws",
        ])
      );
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
    const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await db
      .insert(channelMessageAttachment)
      .values([unsent("cap-stale", { createdAt: old }), unsent("cap-young")]);
    await db
      .update(channelMessageAttachment)
      .set({ createdAt: old })
      .where(eq(channelMessageAttachment.id, uploaded.id));
    h.remove.mockClear();

    await sweepUnsentChannelAttachments();

    const left = await db
      .select({ id: channelMessageAttachment.id })
      .from(channelMessageAttachment)
      .where(
        inArray(channelMessageAttachment.id, [
          uploaded.id,
          "cap-stale",
          "cap-young",
        ])
      );
    const ids = left.map((r) => r.id);
    expect(ids).not.toContain("cap-stale");
    expect(ids).toContain("cap-young");
    expect(ids).toContain(uploaded.id);
    expect(h.remove).toHaveBeenCalledWith("channels/cap-ws/cap-stale.txt");
  });
});
