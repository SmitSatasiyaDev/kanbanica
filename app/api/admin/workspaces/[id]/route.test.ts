import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  audit: vi.fn(),
  enqueueEmail: vi.fn(),
  storageDelete: vi.fn(),
  selectQueue: [] as unknown[][],
  order: [] as string[],
}));

vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.getAdminSession }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/email", () => ({ enqueueEmail: h.enqueueEmail }));
vi.mock("@/lib/storage", () => ({ storage: { delete: h.storageDelete } }));
vi.mock("@/lib/db", () => {
  const select = () => {
    const rows = h.selectQueue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "where", "limit", "leftJoin", "innerJoin"]) {
      chain[m] = () => chain;
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  };
  return {
    db: {
      select: vi.fn(select),
      delete: vi.fn(() => ({
        where: async () => {
          h.order.push("delete-workspace");
        },
      })),
    },
  };
});

import { DELETE } from "./route";

const ctx = { params: Promise.resolve({ id: "ws-1" }) };
const request = () =>
  new NextRequest("http://localhost/api/admin/workspaces/ws-1", {
    method: "DELETE",
    body: JSON.stringify({ reason: "abuse" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.order.length = 0;
  h.getAdminSession.mockResolvedValue({
    user: { id: "admin1", email: "admin@example.com" },
  });
  h.audit.mockResolvedValue(undefined);
  h.enqueueEmail.mockResolvedValue(undefined);
  h.storageDelete.mockImplementation(async (key: string) => {
    h.order.push(`storage:${key}`);
  });
});

// Selects, in order: the workspace, its creator, the files of its tasks
// (attachments and inline images), the files of its channel messages, then the
// agents' images.
function queueWorkspace(
  images: { image: string | null }[],
  files: { fileUrl: string }[] = [],
  name = "Acme",
  channelFiles: { fileUrl: string }[] = []
) {
  h.selectQueue.push(
    [{ id: "ws-1", name, createdBy: "u1" }],
    [{ email: "owner@example.com" }],
    files,
    channelFiles,
    images
  );
}

describe("DELETE /api/admin/workspaces/[id]", () => {
  it("refuses without an admin session", async () => {
    h.getAdminSession.mockResolvedValue(null);
    const res = await DELETE(request(), ctx);
    expect(res.status).toBe(403);
    expect(h.storageDelete).not.toHaveBeenCalled();
  });

  it("deletes the agents' avatar files before the workspace rows", async () => {
    queueWorkspace([
      { image: "avatars/agents/ag1/a.webp" },
      { image: null },
      { image: "avatars/agents/ag2/b.webp" },
    ]);

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.order).toEqual([
      "storage:avatars/agents/ag1/a.webp",
      "storage:avatars/agents/ag2/b.webp",
      "delete-workspace",
    ]);
  });

  it("still deletes the workspace when a stored file cannot be deleted", async () => {
    queueWorkspace([
      { image: "avatars/agents/ag1/a.webp" },
      { image: "avatars/agents/ag2/b.webp" },
    ]);
    h.storageDelete.mockRejectedValueOnce(new Error("gone"));

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.storageDelete).toHaveBeenCalledTimes(2);
    expect(h.order).toContain("delete-workspace");
  });

  it("deletes the task attachment and inline image files before the workspace rows", async () => {
    queueWorkspace(
      [{ image: "avatars/agents/ag1/a.webp" }],
      [
        { fileUrl: "attachments/ws-1/t1/u1/report.pdf" },
        { fileUrl: "attachments/ws-1/t2/u2/inline.png" },
      ]
    );

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.order).toEqual([
      "storage:attachments/ws-1/t1/u1/report.pdf",
      "storage:attachments/ws-1/t2/u2/inline.png",
      "storage:avatars/agents/ag1/a.webp",
      "delete-workspace",
    ]);
  });

  it("deletes the channel message attachment files before the workspace rows", async () => {
    queueWorkspace(
      [{ image: "avatars/agents/ag1/a.webp" }],
      [{ fileUrl: "attachments/ws-1/t1/u1/report.pdf" }],
      "Acme",
      [
        { fileUrl: "channels/ws-1/c1/m1/notes.txt" },
        { fileUrl: "channels/ws-1/c2/m2/photo.png" },
      ]
    );

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.order).toEqual([
      "storage:attachments/ws-1/t1/u1/report.pdf",
      "storage:channels/ws-1/c1/m1/notes.txt",
      "storage:channels/ws-1/c2/m2/photo.png",
      "storage:avatars/agents/ag1/a.webp",
      "delete-workspace",
    ]);
  });

  it("still deletes the workspace when a channel file cannot be deleted", async () => {
    queueWorkspace([], [], "Acme", [
      { fileUrl: "channels/a/1" },
      { fileUrl: "channels/a/2" },
    ]);
    h.storageDelete.mockRejectedValueOnce(new Error("gone"));

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.storageDelete).toHaveBeenCalledTimes(2);
    expect(h.order).toContain("delete-workspace");
  });

  it("still deletes the workspace when a task file cannot be deleted", async () => {
    queueWorkspace(
      [],
      [{ fileUrl: "attachments/a/1" }, { fileUrl: "attachments/a/2" }]
    );
    h.storageDelete.mockRejectedValueOnce(new Error("gone"));

    const res = await DELETE(request(), ctx);

    expect(res.status).toBe(200);
    expect(h.storageDelete).toHaveBeenCalledTimes(2);
    expect(h.order).toContain("delete-workspace");
  });

  it("escapes the workspace name and the reason in the notice email", async () => {
    queueWorkspace([], [], `<img src=x onerror="alert(1)"> & Co`);
    const req = new NextRequest("http://localhost/api/admin/workspaces/ws-1", {
      method: "DELETE",
      body: JSON.stringify({ reason: "<script>x</script>" }),
    });

    const res = await DELETE(req, ctx);

    expect(res.status).toBe(200);
    const mail = h.enqueueEmail.mock.calls[0][0] as {
      html: string;
      text: string;
    };
    expect(mail.html).not.toContain("<img");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; Co"
    );
    expect(mail.html).toContain("&lt;script&gt;x&lt;/script&gt;");
    // The plain-text part is not HTML and keeps the raw name.
    expect(mail.text).toContain(`<img src=x onerror="alert(1)"> & Co`);
  });

  it("touches no storage when no agent has an image", async () => {
    queueWorkspace([{ image: null }]);
    const res = await DELETE(request(), ctx);
    expect(res.status).toBe(200);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.order).toEqual(["delete-workspace"]);
  });
});
