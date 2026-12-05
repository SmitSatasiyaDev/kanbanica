import { NextRequest } from "next/server";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  mcpEnabled: vi.fn(),
  membership: vi.fn(),
  rateLimit: vi.fn(),
  refresh: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  lib: {
    getAgentImage: vi.fn(),
    setAgentImage: vi.fn(),
  },
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/integration-settings", () => ({ isMcpEnabled: h.mcpEnabled }));
vi.mock("@/lib/permissions", () => ({ getWorkspaceMembership: h.membership }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: h.rateLimit }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: h.refresh }));
vi.mock("@/lib/storage", () => ({
  storage: { upload: h.upload, delete: h.remove },
}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/agents", async (orig) => ({
  ...(await orig<typeof import("@/lib/agents")>()),
  ...h.lib,
}));

import { AgentError } from "@/lib/agents";
import { DELETE, POST } from "./route";

const ctx = {
  params: Promise.resolve({ workspaceId: "ws-1", agentId: "ag1" }),
};

async function pngFile(type = "image/png", name = "a.png") {
  const buf = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "#336699" },
  })
    .png()
    .toBuffer();
  return new File([new Uint8Array(buf)], name, { type });
}

function postWith(file: File | null) {
  const form = new FormData();
  if (file) {
    form.set("image", file);
  }
  return new NextRequest("http://localhost/api/avatar", {
    method: "POST",
    body: form,
  });
}

const deleteRequest = () =>
  new NextRequest("http://localhost/api/avatar", { method: "DELETE" });

beforeEach(() => {
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  h.mcpEnabled.mockResolvedValue(true);
  h.membership.mockResolvedValue({ role: "ADMIN" });
  h.rateLimit.mockReturnValue({ ok: true, retryAfter: 0 });
  h.lib.getAgentImage.mockResolvedValue(null);
  h.lib.setAgentImage.mockResolvedValue(null);
  h.upload.mockResolvedValue(undefined);
  h.remove.mockResolvedValue(undefined);
});

describe.each([
  ["POST", async () => POST(postWith(await pngFile()), ctx)],
  ["DELETE", async () => DELETE(deleteRequest(), ctx)],
] as const)("%s gates", (_method, call) => {
  it("answers 401 without a session", async () => {
    h.getSession.mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
  });

  it("answers 404 when MCP is off", async () => {
    h.mcpEnabled.mockResolvedValue(false);
    const res = await call();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });

  it("answers 403 for a workspace member", async () => {
    h.membership.mockResolvedValue({ role: "MEMBER" });
    const res = await call();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
    expect(h.lib.getAgentImage).not.toHaveBeenCalled();
  });

  it("answers 403 for someone outside the workspace", async () => {
    h.membership.mockResolvedValue(null);
    expect((await call()).status).toBe(403);
  });

  it("answers 404 for an agent of another workspace", async () => {
    h.lib.getAgentImage.mockRejectedValue(new AgentError("NOT_FOUND"));
    const res = await call();
    expect(res.status).toBe(404);
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.lib.setAgentImage).not.toHaveBeenCalled();
  });
});

describe("POST", () => {
  it("stores a resized WebP under the agent's avatar folder", async () => {
    const res = await POST(postWith(await pngFile()), ctx);

    expect(res.status).toBe(200);
    const { image } = await res.json();
    expect(image).toMatch(/^avatars\/agents\/ag1\/[0-9a-f-]{36}\.webp$/u);
    expect(h.upload).toHaveBeenCalledTimes(1);
    const [key, body, options] = h.upload.mock.calls[0];
    expect(key).toBe(image);
    expect(options).toEqual({ contentType: "image/webp" });
    const meta = await sharp(body).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 256, height: 256 });
    expect(h.lib.setAgentImage).toHaveBeenCalledWith("ws-1", "ag1", image);
    expect(h.refresh).toHaveBeenCalledWith("ws-1");
  });

  it("deletes the old avatar only after the new one is stored and saved", async () => {
    const order: string[] = [];
    h.upload.mockImplementation(async () => {
      order.push("upload");
    });
    h.lib.setAgentImage.mockImplementation(async () => {
      order.push("db");
      return "avatars/agents/ag1/old.webp";
    });
    h.remove.mockImplementation(async () => {
      order.push("remove-old");
    });
    const res = await POST(postWith(await pngFile()), ctx);
    expect(res.status).toBe(200);
    expect(order).toEqual(["upload", "db", "remove-old"]);
    expect(h.remove).toHaveBeenCalledWith("avatars/agents/ag1/old.webp");
  });

  it("deletes the key setAgentImage returns, not the one read before the upload", async () => {
    // A concurrent upload replaced the image after authorize read it.
    h.lib.getAgentImage.mockResolvedValue("avatars/agents/ag1/stale.webp");
    h.lib.setAgentImage.mockResolvedValue("avatars/agents/ag1/other.webp");
    await POST(postWith(await pngFile()), ctx);
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.remove).toHaveBeenCalledWith("avatars/agents/ag1/other.webp");
  });

  it("deletes the stored upload and rethrows when saving the key fails", async () => {
    h.lib.setAgentImage.mockRejectedValue(new Error("db down"));
    await expect(POST(postWith(await pngFile()), ctx)).rejects.toThrow(
      "db down"
    );
    const [key] = h.upload.mock.calls[0];
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.remove).toHaveBeenCalledWith(key);
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("deletes the stored upload and answers 404 when the agent was deleted meanwhile", async () => {
    h.lib.setAgentImage.mockRejectedValue(new AgentError("NOT_FOUND"));
    const res = await POST(postWith(await pngFile()), ctx);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    const [key] = h.upload.mock.calls[0];
    expect(h.remove).toHaveBeenCalledWith(key);
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("still succeeds when deleting the old avatar fails", async () => {
    h.lib.setAgentImage.mockResolvedValue("avatars/agents/ag1/old.webp");
    h.remove.mockRejectedValue(new Error("gone"));
    const res = await POST(postWith(await pngFile()), ctx);
    expect(res.status).toBe(200);
    expect(h.upload).toHaveBeenCalled();
    expect(h.lib.setAgentImage).toHaveBeenCalled();
  });

  it("keeps the old file and the database untouched when the image cannot be processed", async () => {
    h.lib.getAgentImage.mockResolvedValue("avatars/agents/ag1/old.webp");
    // Passes the type and size checks, but is not an image Sharp can read.
    const corrupt = new File(["this is not an image"], "a.png", {
      type: "image/png",
    });
    const res = await POST(postWith(corrupt), ctx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Could not read that image" });
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.lib.setAgentImage).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("keeps the old file when the upload fails", async () => {
    h.lib.getAgentImage.mockResolvedValue("avatars/agents/ag1/old.webp");
    h.upload.mockRejectedValue(new Error("storage down"));
    await expect(POST(postWith(await pngFile()), ctx)).rejects.toThrow(
      "storage down"
    );
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.lib.setAgentImage).not.toHaveBeenCalled();
  });

  it("rate limits per user", async () => {
    h.rateLimit.mockReturnValue({ ok: false, retryAfter: 17 });
    const res = await POST(postWith(await pngFile()), ctx);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("17");
    expect(h.rateLimit).toHaveBeenCalledWith("agent-avatar:u1", 20, 60_000);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("rejects a missing image", async () => {
    const res = await POST(postWith(null), ctx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "No image provided" });
  });

  it("rejects a file type that is not an image", async () => {
    const res = await POST(
      postWith(new File(["x"], "a.svg", { type: "image/svg+xml" })),
      ctx
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "Only JPEG, PNG, WebP, or GIF images are allowed",
    });
  });

  it("rejects a file over 2 MB", async () => {
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "a.png", {
      type: "image/png",
    });
    const res = await POST(postWith(big), ctx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Image must be under 2 MB" });
    expect(h.upload).not.toHaveBeenCalled();
  });
});

describe("DELETE", () => {
  it("clears the image in the database before deleting the stored file", async () => {
    const order: string[] = [];
    h.lib.setAgentImage.mockImplementation(async () => {
      order.push("db");
      return "avatars/agents/ag1/old.webp";
    });
    h.remove.mockImplementation(async () => {
      order.push("remove");
    });
    await DELETE(deleteRequest(), ctx);
    expect(order).toEqual(["db", "remove"]);
  });

  it("deletes the stored file and clears the image", async () => {
    h.lib.setAgentImage.mockResolvedValue("avatars/agents/ag1/old.webp");
    const res = await DELETE(deleteRequest(), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ image: null });
    expect(h.remove).toHaveBeenCalledWith("avatars/agents/ag1/old.webp");
    expect(h.lib.setAgentImage).toHaveBeenCalledWith("ws-1", "ag1", null);
    expect(h.refresh).toHaveBeenCalledWith("ws-1");
  });

  it("still clears the image when the stored file cannot be deleted", async () => {
    h.lib.setAgentImage.mockResolvedValue("avatars/agents/ag1/old.webp");
    h.remove.mockRejectedValue(new Error("gone"));
    const res = await DELETE(deleteRequest(), ctx);
    expect(res.status).toBe(200);
    expect(h.lib.setAgentImage).toHaveBeenCalledWith("ws-1", "ag1", null);
  });

  it("answers 404 when the agent was deleted meanwhile", async () => {
    h.lib.setAgentImage.mockRejectedValue(new AgentError("NOT_FOUND"));
    const res = await DELETE(deleteRequest(), ctx);
    expect(res.status).toBe(404);
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("deletes nothing when there was no image", async () => {
    h.lib.setAgentImage.mockResolvedValue(null);
    const res = await DELETE(deleteRequest(), ctx);
    expect(res.status).toBe(200);
    expect(h.remove).not.toHaveBeenCalled();
  });
});
