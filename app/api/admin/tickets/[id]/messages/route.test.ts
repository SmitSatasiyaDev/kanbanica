import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  admin: vi.fn(),
  notify: vi.fn(),
  selects: [] as unknown[][],
  inserted: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.admin }));
vi.mock("@/lib/support/tickets", () => ({
  notifyUserOfAdminReply: h.notify,
}));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => h.selects.shift() ?? [] }),
      }),
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        h.inserted.push(row);
        return { returning: async () => [row] };
      },
    }),
    update: () => ({
      set: (row: Record<string, unknown>) => {
        h.updated.push(row);
        return { where: async () => undefined };
      },
    }),
  },
}));

import { POST } from "./route";

function post(body: unknown, raw?: string) {
  return POST(
    new Request("http://localhost/api/admin/tickets/t1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw ?? JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({ id: "t1" }) }
  );
}

describe("POST /api/admin/tickets/[id]/messages", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.selects.length = 0;
    h.inserted.length = 0;
    h.updated.length = 0;
    h.admin.mockResolvedValue({ user: { id: "a1", email: "a@x.io" } });
    h.selects.push([{ id: "t1", status: "OPEN" }]);
  });

  it("non-admin gets 403", async () => {
    h.admin.mockResolvedValue(null);

    expect((await post({ body: "Hi" })).status).toBe(403);
    expect(h.inserted).toHaveLength(0);
  });

  it("answers 400 with an error for malformed JSON instead of crashing", async () => {
    const res = await post(null, "{nope");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON" });
  });

  it("answers 400 when the JSON is not an object", async () => {
    for (const raw of [null, "x", 4, [1]]) {
      expect((await post(raw)).status).toBe(400);
    }
    expect(h.inserted).toHaveLength(0);
  });

  it("refuses a body that is not a non-blank string", async () => {
    for (const body of [undefined, null, 5, {}, ["x"], "", "   "]) {
      const res = await post({ body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(h.inserted).toHaveLength(0);
  });

  it("refuses a body over 10,000 characters", async () => {
    const res = await post({ body: "a".repeat(10_001) });

    expect(res.status).toBe(400);
    expect(h.inserted).toHaveLength(0);
  });

  it("refuses an isInternalNote that is not a boolean", async () => {
    for (const isInternalNote of ["false", "0", 0, 1, null, {}]) {
      h.selects.push([{ id: "t1", status: "OPEN" }]);
      const res = await post({ body: "Hello", isInternalNote });
      expect(res.status, JSON.stringify(isInternalNote)).toBe(400);
    }
    expect(h.inserted).toHaveLength(0);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("stores an internal note without a status change or an email", async () => {
    const res = await post({ body: "Escalate", isInternalNote: true });

    expect(res.status).toBe(200);
    expect(h.inserted[0]).toMatchObject({
      isInternalNote: true,
      isAdmin: true,
      body: "Escalate",
    });
    expect(h.updated).toHaveLength(0);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("stores a reply, moves an open ticket to in progress and emails the user", async () => {
    const res = await post({ body: "We fixed it" });

    expect(res.status).toBe(200);
    expect(h.inserted[0]).toMatchObject({ isInternalNote: false });
    expect(h.updated[0]).toMatchObject({ status: "IN_PROGRESS" });
    expect(h.notify).toHaveBeenCalledWith({ ticketId: "t1" });
  });

  it("answers 404 for a missing ticket", async () => {
    h.selects.length = 0;

    expect((await post({ body: "Hi" })).status).toBe(404);
  });
});
