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

  it("refuses wrong types, blank text and over-long text with a 400 error", async () => {
    const bad = [
      { ...valid, title: 4 },
      { ...valid, title: "  " },
      { ...valid, category: "" },
      { ...valid, slug: 9 },
      { ...valid, body: null },
      { ...valid, title: "t".repeat(201) },
      { ...valid, category: "c".repeat(101) },
      { ...valid, slug: "s".repeat(101) },
      { ...valid, body: "b".repeat(100_001) },
    ];
    for (const input of bad) {
      const res = await post(input);
      expect(res.status, JSON.stringify(input).slice(0, 80)).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect(h.create).not.toHaveBeenCalled();
  });

  it("passes trimmed values and the slug to the service", async () => {
    await post({ ...valid, title: "  Invite your team ", slug: " invite " });

    expect(h.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Invite your team",
        slug: "invite",
        isPublished: false,
      })
    );
  });

  it("answers 400 for a body that is not JSON", async () => {
    const res = await POST(
      new Request("http://localhost/api/admin/support/help", {
        method: "POST",
        body: "{not json",
      }) as never
    );

    expect(res.status).toBe(400);
  });

  it("answers 400 for a JSON body that is not an object", async () => {
    for (const raw of [null, "text", 5, [1]]) {
      const res = await post(raw);
      expect(res.status).toBe(400);
    }
  });
});
