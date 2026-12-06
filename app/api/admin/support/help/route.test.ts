import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  admin: vi.fn(),
  create: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.admin }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/support/help-articles", () => ({
  createHelpArticle: h.create,
}));

import { POST } from "./route";

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/admin/support/help", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }) as never
  );
}

const valid = {
  title: "Invite your team",
  category: "Getting started",
  body: "Text",
};

describe("POST /api/admin/support/help", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.admin.mockResolvedValue({ user: { id: "a1", email: "a@x.io" } });
    h.create.mockResolvedValue({ article: { id: "h1" } });
  });

  it("non-admin gets 403 and nothing is created", async () => {
    h.admin.mockResolvedValue(null);

    const res = await post({ ...valid, isPublished: true });

    expect(res.status).toBe(403);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("passes isPublished: true through so the article is created published", async () => {
    const res = await post({ ...valid, isPublished: true });

    expect(res.status).toBe(201);
    expect(h.create).toHaveBeenCalledWith(
      expect.objectContaining({ isPublished: true })
    );
  });

  it("creates a draft when isPublished is false or missing", async () => {
    await post({ ...valid, isPublished: false });
    await post(valid);

    expect(h.create.mock.calls[0][0]).toMatchObject({ isPublished: false });
    expect(h.create.mock.calls[1][0]).toMatchObject({ isPublished: false });
  });

  it("refuses an isPublished that is not a boolean", async () => {
    for (const bad of ["true", 1, null, {}]) {
      const res = await post({ ...valid, isPublished: bad });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "isPublished must be true or false",
      });
    }
    expect(h.create).not.toHaveBeenCalled();
  });
});
