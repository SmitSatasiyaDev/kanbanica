import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  admin: vi.fn(),
  selects: [] as unknown[][],
  updated: [] as Record<string, unknown>[],
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.admin }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => h.selects.shift() ?? [] }),
      }),
    }),
    update: () => ({
      set: (row: Record<string, unknown>) => {
        h.updated.push(row);
        return { where: async () => undefined };
      },
    }),
  },
}));

import { PATCH } from "./route";

function patch(body: unknown, raw?: string) {
  return PATCH(
    new Request("http://localhost/api/admin/tickets/t1/assign", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: raw ?? JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({ id: "t1" }) }
  );
}

describe("PATCH /api/admin/tickets/[id]/assign", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.selects.length = 0;
    h.updated.length = 0;
    h.admin.mockResolvedValue({ user: { id: "a1", email: "a@x.io" } });
  });

  it("non-admin gets 403", async () => {
    h.admin.mockResolvedValue(null);

    expect((await patch({ adminId: "a2" })).status).toBe(403);
    expect(h.updated).toHaveLength(0);
  });

  it("answers 400 with an error for malformed JSON", async () => {
    const res = await patch(null, "{nope");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON" });
  });

  it("requires adminId to be a non-empty string", async () => {
    for (const raw of [
      null,
      "a2",
      [],
      {},
      { adminId: 5 },
      { adminId: ["a2"] },
      { adminId: "" },
      { adminId: {} },
    ]) {
      const res = await patch(raw);
      expect(res.status, JSON.stringify(raw)).toBe(400);
    }
    expect(h.updated).toHaveLength(0);
  });

  it("answers 404 for a missing ticket", async () => {
    const res = await patch({ adminId: "a2" });

    expect(res.status).toBe(404);
  });

  it("refuses an id that is not an existing, unbanned admin", async () => {
    for (const target of [
      [],
      [{ id: "u2", role: "user", banned: false }],
      [{ id: "a2", role: "admin", banned: true }],
    ]) {
      h.selects.push([{ id: "t1" }], target);
      const res = await patch({ adminId: "u2" });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "adminId must be an existing admin",
      });
    }
    expect(h.updated).toHaveLength(0);
  });

  it("assigns an existing admin", async () => {
    h.selects.push(
      [{ id: "t1" }],
      [{ id: "a2", role: "admin", banned: false }]
    );

    const res = await patch({ adminId: "a2" });

    expect(res.status).toBe(200);
    expect(h.updated[0]).toMatchObject({ assignedTo: "a2" });
  });
});
