import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: vi.fn(),
  create: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.session } } }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/support/tickets", () => ({ createTicket: h.create }));

import { POST } from "./route";

function post(body: unknown, raw?: string) {
  return POST(
    new Request("http://localhost/api/support/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw ?? JSON.stringify(body),
    }) as never
  );
}

const valid = {
  subject: "Cannot attach large files",
  body: "The upload spinner never finishes for a 7 MB PDF.",
  category: "technical",
};

describe("POST /api/support/tickets", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.session.mockResolvedValue({ user: { id: "u1", email: "u@x.io" } });
    h.create.mockResolvedValue({ ticket: { id: "t1" } });
  });

  it("answers 401 without a session", async () => {
    h.session.mockResolvedValue(null);

    expect((await post(valid)).status).toBe(401);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("creates a ticket from valid text fields", async () => {
    const res = await post(valid);

    expect(res.status).toBe(201);
    expect(h.create).toHaveBeenCalledWith(
      expect.objectContaining({ subject: valid.subject, category: "TECHNICAL" })
    );
  });

  it("refuses a subject or body that is not a string", async () => {
    // A number has no .length, so it used to slip past the length checks.
    const bad = [
      { ...valid, subject: 12345 },
      { ...valid, subject: ["Cannot attach large files"] },
      { ...valid, subject: { length: 10 } },
      { ...valid, body: 1234567890123456789012345 },
      { ...valid, body: { length: 30 } },
    ];
    for (const input of bad) {
      const res = await post(input);
      expect(res.status, JSON.stringify(input)).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect(h.create).not.toHaveBeenCalled();
  });

  it("refuses a category that is not a string", async () => {
    for (const category of [5, ["technical"], {}, true]) {
      const res = await post({ ...valid, category });
      expect(res.status, JSON.stringify(category)).toBe(400);
    }
    expect(h.create).not.toHaveBeenCalled();
  });

  it("refuses a body that is not a JSON object", async () => {
    for (const raw of [null, "x", 3, []]) {
      expect((await post(raw)).status).toBe(400);
    }
    expect((await post(null, "{nope")).status).toBe(400);
  });
});
