import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: null as null | {
    user: { id: string; name: string; email: string };
  },
  listWaitingOnMe: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn(async () => h.session) } },
}));
vi.mock("@/lib/services/task-service", () => ({ listMyTasks: vi.fn() }));
vi.mock("@/lib/services/waiting-queue", () => ({
  listWaitingOnMe: h.listWaitingOnMe,
}));

import { getWaitingOnMe } from "@/app/actions/my-tasks";

beforeEach(() => {
  h.session = null;
  h.listWaitingOnMe.mockReset();
});

describe("getWaitingOnMe", () => {
  it("returns Unauthorized without a session and reads nothing", async () => {
    expect(await getWaitingOnMe()).toEqual({ error: "Unauthorized" });
    expect(h.listWaitingOnMe).not.toHaveBeenCalled();
  });

  it("asks for every task as the web actor and returns the tasks", async () => {
    h.session = { user: { id: "u1", name: "Rohit", email: "r@x.io" } };
    const tasks = [{ id: "t1" }];
    h.listWaitingOnMe.mockResolvedValue({ ok: true, tasks, nextCursor: null });

    expect(await getWaitingOnMe()).toEqual({ tasks });
    expect(h.listWaitingOnMe).toHaveBeenCalledWith(
      {
        userId: "u1",
        name: "Rohit",
        email: "r@x.io",
        source: "web",
        scope: "write",
        workspaceId: null,
      },
      { limit: null }
    );
  });

  it("passes a service error through", async () => {
    h.session = { user: { id: "u1", name: "Rohit", email: "r@x.io" } };
    h.listWaitingOnMe.mockResolvedValue({ error: "Invalid cursor" });

    expect(await getWaitingOnMe()).toEqual({ error: "Invalid cursor" });
  });
});
