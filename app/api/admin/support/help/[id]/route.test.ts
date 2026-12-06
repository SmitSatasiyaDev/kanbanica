import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  admin: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.admin }));
vi.mock("@/lib/support/help-articles", () => ({
  updateHelpArticle: h.update,
  deleteHelpArticle: h.remove,
}));

import { PATCH } from "./route";

function patch(body: unknown) {
  return PATCH(
    new Request("http://localhost/api/admin/support/help/h1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({ id: "h1" }) }
  );
}

describe("PATCH /api/admin/support/help/[id]", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.admin.mockResolvedValue({ user: { id: "a1", email: "a@x.io" } });
    h.update.mockResolvedValue({ article: { id: "h1" } });
  });

  it("non-admin gets 403 and nothing changes", async () => {
    h.admin.mockResolvedValue(null);

    const res = await patch({ isPublished: true });

    expect(res.status).toBe(403);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("passes only the validated keys to the service", async () => {
    const res = await patch({
      isPublished: true,
      title: " New title ",
      authorId: "evil",
    });

    expect(res.status).toBe(200);
    expect(h.update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "h1",
        updates: { isPublished: true, title: "New title" },
      })
    );
  });

  it("refuses a string isPublished instead of storing it as published", async () => {
    const res = await patch({ isPublished: "true" });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "isPublished must be true or false",
    });
    expect(h.update).not.toHaveBeenCalled();
  });

  it("refuses blank text, a null body and over-long text", async () => {
    const bad = [
      { title: "" },
      { category: "   " },
      { slug: "" },
      { body: null },
      { title: "t".repeat(201) },
      { slug: "s".repeat(101) },
      { category: "c".repeat(101) },
      { body: "b".repeat(100_001) },
    ];
    for (const input of bad) {
      const res = await patch(input);
      expect(res.status, JSON.stringify(input).slice(0, 60)).toBe(400);
    }
    expect(h.update).not.toHaveBeenCalled();
  });

  it("refuses an empty change set", async () => {
    const res = await patch({});

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Nothing to update" });
  });

  it("answers 400 for a JSON body that is not an object", async () => {
    for (const raw of [null, "x", 3, [1]]) {
      expect((await patch(raw)).status).toBe(400);
    }
  });

  it("returns the service status for a missing article or a slug clash", async () => {
    h.update.mockResolvedValue({ error: "Slug already in use", status: 409 });

    const res = await patch({ slug: "taken" });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Slug already in use" });
  });
});
