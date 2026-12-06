import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  getWorkspaceMembership: vi.fn(),
  rateLimit: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  insertValues: vi.fn(),
  deleteWhere: vi.fn(),
  unsentCount: 0,
  order: [] as string[],
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceMembership: h.getWorkspaceMembership,
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: h.rateLimit }));
vi.mock("@/lib/storage", () => ({
  storage: { upload: h.upload, delete: h.remove },
}));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => [{ count: h.unsentCount }],
      }),
    }),
    insert: () => ({ values: h.insertValues }),
    delete: () => ({ where: h.deleteWhere }),
  },
}));

import { POST } from "./route";

function uploadRequest() {
  const form = new FormData();
  form.set("file", new File(["hello"], "notes.txt", { type: "text/plain" }));
  form.set("workspaceId", "ws-1");
  return new NextRequest("http://localhost/api/channel-attachments", {
    method: "POST",
    body: form,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.order.length = 0;
  h.unsentCount = 0;
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  h.getWorkspaceMembership.mockResolvedValue({ role: "MEMBER" });
  h.rateLimit.mockReturnValue({ ok: true });
  h.insertValues.mockImplementation(async () => {
    h.order.push("insert-row");
  });
  h.upload.mockImplementation(async () => {
    h.order.push("upload-file");
  });
  h.remove.mockResolvedValue(undefined);
  h.deleteWhere.mockImplementation(async () => {
    h.order.push("delete-row");
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("POST /api/channel-attachments", () => {
  it("saves the row first, then uploads the file, and keeps both", async () => {
    const res = await POST(uploadRequest());

    expect(res.status).toBe(200);
    // A row exists for every file that reaches storage, so the sweep can find it.
    expect(h.order).toEqual(["insert-row", "upload-file"]);
    expect(h.deleteWhere).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("saves an unsent upload with no message id", async () => {
    await POST(uploadRequest());

    const [values] = h.insertValues.mock.calls[0];
    expect(values.messageId).toBeNull();
    expect(values.uploadedBy).toBe("u1");
    expect(values.fileUrl).toMatch(/^channels\/ws-1\//);
    const [key] = h.upload.mock.calls[0];
    expect(key).toBe(values.fileUrl);
  });

  it("deletes the row when the upload fails", async () => {
    h.upload.mockRejectedValue(new Error("storage down"));

    const res = await POST(uploadRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't upload this file." });
    expect(h.deleteWhere).toHaveBeenCalledTimes(1);
  });

  it("deletes the row when the upload throws synchronously", async () => {
    h.upload.mockImplementation(() => {
      throw new Error("sync");
    });

    const res = await POST(uploadRequest());

    expect(res.status).toBe(500);
    expect(h.deleteWhere).toHaveBeenCalledTimes(1);
  });

  it("still answers 500 when removing the row also fails", async () => {
    h.upload.mockRejectedValue(new Error("storage down"));
    h.deleteWhere.mockRejectedValue(new Error("db down"));

    const res = await POST(uploadRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't upload this file." });
  });

  it("uploads nothing when the row cannot be saved", async () => {
    h.insertValues.mockRejectedValue(new Error("db down"));

    const res = await POST(uploadRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't upload this file." });
    expect(h.upload).not.toHaveBeenCalled();
  });

  describe("unsent upload cap", () => {
    it("accepts the 20th unsent file", async () => {
      h.unsentCount = 19;
      expect((await POST(uploadRequest())).status).toBe(200);
    });

    it("refuses the 21st with 429 and stores nothing", async () => {
      h.unsentCount = 20;

      const res = await POST(uploadRequest());

      expect(res.status).toBe(429);
      expect(await res.json()).toEqual({
        error:
          "Too many files waiting to be sent. Send your message or remove some files first.",
      });
      expect(h.insertValues).not.toHaveBeenCalled();
      expect(h.upload).not.toHaveBeenCalled();
    });
  });
});
