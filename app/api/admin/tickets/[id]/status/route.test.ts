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
    new Request("http://localhost/api/admin/tickets/t1/status", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: raw ?? JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({ id: "t1" }) }
  );
}

describe("PATCH /api/admin/tickets/[id]/status", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.selects.length = 0;
    h.updated.length = 0;
    h.admin.mockResolvedValue({ user: { id: "a1", email: "a@x.io" } });
    h.selects.push([{ id: "t1" }]);
  });

  it("non-admin gets 403", async () => {
    h.admin.mockResolvedValue(null);

    expect((await patch({ status: "CLOSED" })).status).toBe(403);
    expect(h.updated).toHaveLength(0);
  });

  it("answers 400 with an error for malformed JSON", async () => {
    const res = await patch(null, "{nope");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON" });
  });

  it("answers 400 when the JSON is not an object or the status is not one of the three", async () => {
    for (const raw of [
      null,
      "CLOSED",
      3,
      [],
      { status: 1 },
      { status: ["OPEN"] },
      { status: "DONE" },
      {},
    ]) {
      h.selects.push([{ id: "t1" }]);
      const res = await patch(raw);
      expect(res.status, JSON.stringify(raw)).toBe(400);
    }
    expect(h.updated).toHaveLength(0);
  });

  it("closes a ticket and stamps closedAt", async () => {
    const res = await patch({ status: "CLOSED" });

    expect(res.status).toBe(200);
    expect(h.updated[0]).toMatchObject({ status: "CLOSED" });
    expect(h.updated[0].closedAt).toBeInstanceOf(Date);
  });

  it("answers 404 for a missing ticket", async () => {
    h.selects.length = 0;

    expect((await patch({ status: "OPEN" })).status).toBe(404);
  });
});
