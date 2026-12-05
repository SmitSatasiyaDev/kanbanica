import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  removeAgentAssignee: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/services/agent-assignment-service", () => ({
  removeAgentAssignee: h.removeAgentAssignee,
}));

import { removeAgentAssigneeAction } from "@/app/actions/agent-assignee";

beforeEach(() => {
  h.getSession.mockReset();
  h.removeAgentAssignee.mockReset();
});

describe("removeAgentAssigneeAction", () => {
  it("unauthorized without a session", async () => {
    h.getSession.mockResolvedValue(null);
    expect(await removeAgentAssigneeAction("t1", "ag1")).toEqual({
      error: "Unauthorized",
    });
    expect(h.removeAgentAssignee).not.toHaveBeenCalled();
  });

  it("passes the web actor", async () => {
    h.getSession.mockResolvedValue({
      user: { id: "u1", name: "Dana", email: "dana@example.com" },
    });
    h.removeAgentAssignee.mockResolvedValue({ ok: true, changed: true });
    expect(await removeAgentAssigneeAction("t1", "ag1")).toEqual({ ok: true });
    expect(h.removeAgentAssignee).toHaveBeenCalledWith(
      {
        userId: "u1",
        name: "Dana",
        email: "dana@example.com",
        source: "web",
        scope: "write",
        workspaceId: null,
      },
      "t1",
      "ag1"
    );
  });

  it("returns the service's error", async () => {
    h.getSession.mockResolvedValue({ user: { id: "u1" } });
    h.removeAgentAssignee.mockResolvedValue({ error: "Forbidden" });
    expect(await removeAgentAssigneeAction("t1", "ag1")).toEqual({
      error: "Forbidden",
    });
  });
});
