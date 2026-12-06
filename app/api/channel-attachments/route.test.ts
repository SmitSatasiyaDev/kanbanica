import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  getWorkspaceMembership: vi.fn(),
  rateLimit: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  insertValues: vi.fn(),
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
  db: { insert: () => ({ values: h.insertValues }) },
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
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  h.getWorkspaceMembership.mockResolvedValue({ role: "MEMBER" });
  h.rateLimit.mockReturnValue({ ok: true });
  h.upload.mockResolvedValue(undefined);
  h.remove.mockResolvedValue(undefined);
  h.insertValues.mockResolvedValue(undefined);
});

describe("POST /api/channel-attachments", () => {
  it("keeps the file when the row is saved", async () => {
    const res = await POST(uploadRequest());

    expect(res.status).toBe(200);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("saves an unsent upload with no message id", async () => {
    await POST(uploadRequest());

    const [values] = h.insertValues.mock.calls[0];
    expect(values.messageId).toBeNull();
    expect(values.uploadedBy).toBe("u1");
    expect(values.fileUrl).toMatch(/^channels\/ws-1\//);
  });

  it("deletes the stored file when the row insert fails", async () => {
    h.insertValues.mockRejectedValue(new Error("fk violation"));

    const res = await POST(uploadRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't upload this file." });
    const [key] = h.upload.mock.calls[0];
    expect(key).toMatch(/^channels\/ws-1\//);
    expect(h.remove).toHaveBeenCalledWith(key);
  });

  it("still answers 500 when the cleanup delete also fails", async () => {
    h.insertValues.mockRejectedValue(new Error("fk violation"));
    h.remove.mockRejectedValue(new Error("storage down"));

    const res = await POST(uploadRequest());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't upload this file." });
  });
});
