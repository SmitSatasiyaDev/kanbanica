import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: vi.fn(),
  reply: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.session } } }));
vi.mock("@/lib/support/tickets", () => ({ replyToTicket: h.reply }));

import { POST } from "./route";

function post(body: unknown, raw?: string) {
  return POST(
    new Request("http://localhost/api/support/tickets/t1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw ?? JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({ id: "t1" }) }
  );
}

describe("POST /api/support/tickets/[id]/messages", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.session.mockResolvedValue({ user: { id: "u1", email: "u@x.io" } });
    h.reply.mockResolvedValue({ wasReopened: false });
  });

  it("sends a reply", async () => {
    const res = await post({ body: "Thanks, that worked." });

    expect(res.status).toBe(200);
    expect(h.reply).toHaveBeenCalledWith(
      expect.objectContaining({ ticketId: "t1", body: "Thanks, that worked." })
    );
  });

  it("answers 400, not a crash, for a body that is not text or not an object", async () => {
    for (const input of [
      { body: 5 },
      { body: { trim: 1 } },
      { body: ["x"] },
      null,
      "x",
    ]) {
      expect((await post(input)).status, JSON.stringify(input)).toBe(400);
    }
    expect((await post(null, "{nope")).status).toBe(400);
    expect(h.reply).not.toHaveBeenCalled();
  });
});
