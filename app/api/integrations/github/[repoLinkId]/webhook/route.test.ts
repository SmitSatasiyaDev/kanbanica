import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ handle: vi.fn() }));

vi.mock("@/lib/git/webhook-handler", () => ({
  handleGithubWebhook: h.handle,
}));

import { GET, POST, runtime } from "./route";

beforeEach(() => {
  h.handle.mockReset();
  h.handle.mockResolvedValue(Response.json({ ok: true }));
});

describe("GitHub webhook route", () => {
  it("runs on the Node runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("POST passes the request and the binding id to the handler", async () => {
    const request = new Request("http://localhost/x", { method: "POST" });
    const res = await POST(request, {
      params: Promise.resolve({ repoLinkId: "abc" }),
    });
    expect(h.handle).toHaveBeenCalledWith(request, "abc");
    expect(res.status).toBe(200);
  });

  it("GET is 405 and allows POST only", async () => {
    const res = GET();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
    expect(await res.json()).toEqual({ error: "Method not allowed" });
  });

  it("exports no other verb", async () => {
    const mod = await import("./route");
    for (const verb of ["PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
      expect(mod).not.toHaveProperty(verb);
    }
  });
});
