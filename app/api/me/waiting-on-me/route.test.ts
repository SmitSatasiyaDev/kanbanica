import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: null as null | {
    user: { id: string; name: string; email: string };
  },
  countWaitingOnMe: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn(async () => h.session) } },
}));
vi.mock("@/lib/services/waiting-queue", () => ({
  countWaitingOnMe: h.countWaitingOnMe,
}));

import { GET } from "@/app/api/me/waiting-on-me/route";

beforeEach(() => {
  h.session = null;
  h.countWaitingOnMe.mockReset();
});

describe("GET /api/me/waiting-on-me", () => {
  it("401 without a session", async () => {
    const res = await GET();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(h.countWaitingOnMe).not.toHaveBeenCalled();
  });

  it("returns the count for the web actor", async () => {
    h.session = { user: { id: "u1", name: "Rohit", email: "r@x.io" } };
    h.countWaitingOnMe.mockResolvedValue(3);

    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 3 });
    expect(h.countWaitingOnMe).toHaveBeenCalledWith({
      userId: "u1",
      name: "Rohit",
      email: "r@x.io",
      source: "web",
      scope: "write",
      workspaceId: null,
    });
  });
});
