import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  audit: vi.fn(),
  mcpEnabled: vi.fn(),
  membership: vi.fn(),
  refresh: vi.fn(),
  storageDelete: vi.fn(),
  lib: {
    listAgents: vi.fn(),
    createAgent: vi.fn(),
    updateAgent: vi.fn(),
    issueAgentToken: vi.fn(),
    revokeAgentToken: vi.fn(),
    getAgentImage: vi.fn(),
    deleteAgent: vi.fn(),
  },
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/integration-settings", () => ({ isMcpEnabled: h.mcpEnabled }));
vi.mock("@/lib/permissions", () => ({ getWorkspaceMembership: h.membership }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: h.refresh }));
vi.mock("@/lib/storage", () => ({ storage: { delete: h.storageDelete } }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/agents", async (orig) => ({
  ...(await orig<typeof import("@/lib/agents")>()),
  ...h.lib,
}));

import {
  createWorkspaceAgent,
  deleteWorkspaceAgent,
  listWorkspaceAgents,
  regenerateAgentToken,
  revokeWorkspaceAgentToken,
  updateWorkspaceAgent,
} from "@/app/actions/agent";
import type { AgentErrorCode } from "@/lib/agents";
import { AgentError } from "@/lib/agents";

const PLAIN = "kbn_PLAINTEXTSECRETVALUE0123456789abcdefghijk";
const PATHS = ["/ws-1/settings/agents"];

const createInput = {
  workspaceId: "ws-1",
  name: "Release Bot",
  scope: "write",
  grants: [{ spaceId: "s1", level: "edit" }],
  expiresInDays: 90,
};
const updateInput = {
  workspaceId: "ws-1",
  agentId: "ag1",
  name: "Release Bot 2",
  scope: "read",
  grants: [],
};
const idsInput = { workspaceId: "ws-1", agentId: "ag1" };
const regenInput = { ...idsInput, expiresInDays: 30 };

// What the lib returns about the agent, for the audit entries.
const INFO = { name: "Release Bot", scope: "write", grantCount: 2 };

const MESSAGES = {
  invalid: "Please check the agent details and try again.",
  disabled: "API access is turned off for this platform.",
  admin: "Only workspace Owners and Admins can manage agents.",
};

beforeEach(() => {
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({ user: { id: "u1", email: "a@b.c" } });
  h.mcpEnabled.mockResolvedValue(true);
  h.membership.mockResolvedValue({ role: "ADMIN" });
  h.lib.createAgent.mockResolvedValue({
    agentId: "ag1",
    token: PLAIN,
    tokenPrefix: "PLAINTEX",
  });
  h.lib.issueAgentToken.mockResolvedValue({
    token: PLAIN,
    tokenPrefix: "PLAINTEX",
    ...INFO,
  });
  h.lib.updateAgent.mockResolvedValue({
    ...INFO,
    previousName: "Old Name",
    name: "Release Bot 2",
    scope: "read",
    grantCount: 0,
  });
  h.lib.revokeAgentToken.mockResolvedValue(INFO);
  h.lib.deleteAgent.mockResolvedValue(INFO);
  h.lib.getAgentImage.mockResolvedValue(null);
  h.lib.listAgents.mockResolvedValue([]);
  h.storageDelete.mockResolvedValue(undefined);
});

// Every action, called with valid input. `lib` is the call that must stay
// untouched when a gate refuses.
const actions: [
  string,
  (input?: unknown) => Promise<unknown>,
  unknown,
  string,
][] = [
  [
    "listWorkspaceAgents",
    () => listWorkspaceAgents("ws-1"),
    undefined,
    "listAgents",
  ],
  ["createWorkspaceAgent", createWorkspaceAgent, createInput, "createAgent"],
  ["updateWorkspaceAgent", updateWorkspaceAgent, updateInput, "updateAgent"],
  ["regenerateAgentToken", regenerateAgentToken, regenInput, "issueAgentToken"],
  [
    "revokeWorkspaceAgentToken",
    revokeWorkspaceAgentToken,
    idsInput,
    "revokeAgentToken",
  ],
  ["deleteWorkspaceAgent", deleteWorkspaceAgent, idsInput, "deleteAgent"],
];

describe.each(actions)("%s gates", (_name, run, input, libFn) => {
  const lib = () => h.lib[libFn as keyof typeof h.lib];

  it("requires a session", async () => {
    h.getSession.mockResolvedValue(null);
    expect(await run(input)).toEqual({ error: "Unauthorized" });
    expect(lib()).not.toHaveBeenCalled();
  });

  it("is refused when MCP is disabled", async () => {
    h.mcpEnabled.mockResolvedValue(false);
    expect(await run(input)).toEqual({ error: MESSAGES.disabled });
    expect(lib()).not.toHaveBeenCalled();
  });

  it("refuses a workspace member", async () => {
    h.membership.mockResolvedValue({ role: "MEMBER" });
    expect(await run(input)).toEqual({ error: MESSAGES.admin });
    expect(lib()).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("refuses a non-member", async () => {
    h.membership.mockResolvedValue(null);
    expect(await run(input)).toEqual({ error: MESSAGES.admin });
    expect(lib()).not.toHaveBeenCalled();
  });

  it("allows an owner", async () => {
    h.membership.mockResolvedValue({ role: "OWNER" });
    expect(await run(input)).not.toHaveProperty("error");
  });
});

describe("input validation", () => {
  it.each([
    { ...createInput, name: "   " },
    { ...createInput, name: "x".repeat(61) },
    { ...createInput, scope: "admin" },
    { ...createInput, expiresInDays: 7 },
    { ...createInput, grants: [{ spaceId: "s1", level: "owner" }] },
    { ...createInput, grants: "all" },
    { ...createInput, workspaceId: 5 },
    null,
  ])("createWorkspaceAgent rejects %#", async (bad) => {
    expect(await createWorkspaceAgent(bad)).toEqual({
      error: MESSAGES.invalid,
    });
    expect(h.lib.createAgent).not.toHaveBeenCalled();
    expect(h.membership).not.toHaveBeenCalled();
  });

  it.each(["comment", "tasks"] as const)(
    "createWorkspaceAgent and updateWorkspaceAgent accept the %s scope",
    async (scope) => {
      expect(await createWorkspaceAgent({ ...createInput, scope })).not.toEqual(
        { error: MESSAGES.invalid }
      );
      expect(h.lib.createAgent).toHaveBeenCalledWith(
        expect.objectContaining({ scope })
      );
      expect(await updateWorkspaceAgent({ ...updateInput, scope })).toEqual({
        ok: true,
      });
      expect(h.lib.updateAgent).toHaveBeenCalledWith(
        expect.objectContaining({ scope })
      );
    }
  );

  it("updateWorkspaceAgent rejects an input without an agent id", async () => {
    expect(await updateWorkspaceAgent({ workspaceId: "ws-1" })).toEqual({
      error: MESSAGES.invalid,
    });
    expect(h.lib.updateAgent).not.toHaveBeenCalled();
  });

  it("regenerateAgentToken rejects a bad expiry", async () => {
    expect(
      await regenerateAgentToken({ ...idsInput, expiresInDays: 10 })
    ).toEqual({ error: MESSAGES.invalid });
    expect(h.lib.issueAgentToken).not.toHaveBeenCalled();
  });

  it("listWorkspaceAgents rejects an empty workspace id", async () => {
    expect(await listWorkspaceAgents("")).toEqual({ error: MESSAGES.invalid });
  });
});

describe("createWorkspaceAgent", () => {
  it("passes the session user as owner and returns the token once", async () => {
    const result = await createWorkspaceAgent(createInput);
    expect(result).toEqual({
      agentId: "ag1",
      token: PLAIN,
      prefix: "PLAINTEX",
    });
    expect(h.lib.createAgent).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      ownerUserId: "u1",
      name: "Release Bot",
      scope: "write",
      grants: [{ spaceId: "s1", level: "edit" }],
      expiresInDays: 90,
    });
  });

  it("audits agent.created without any token or hash key", async () => {
    await createWorkspaceAgent(createInput);
    expect(h.audit).toHaveBeenCalledTimes(1);
    const [[entry]] = h.audit.mock.calls;
    expect(entry).toMatchObject({
      action: "agent.created",
      entityType: "agent",
      entityId: "ag1",
      actorId: "u1",
      metadata: {
        workspaceId: "ws-1",
        name: "Release Bot",
        scope: "write",
        grantCount: 1,
      },
    });
    const keys = Object.keys(entry.metadata).join(",").toLowerCase();
    expect(keys).not.toContain("token");
    expect(keys).not.toContain("hash");
    expect(JSON.stringify(entry)).not.toContain(PLAIN);
  });

  it("refreshes the agents settings page", async () => {
    await createWorkspaceAgent(createInput);
    expect(h.refresh).toHaveBeenCalledWith("ws-1", PATHS);
  });

  it("does not audit or refresh when the lib refuses", async () => {
    h.lib.createAgent.mockRejectedValue(new AgentError("NAME_TAKEN"));
    await createWorkspaceAgent(createInput);
    expect(h.audit).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ["NOT_FOUND", "Agent not found."],
    ["NAME_TAKEN", "An agent with this name already exists in this workspace."],
    [
      "LIMIT_REACHED",
      "This workspace already has 25 agents. Delete one first.",
    ],
    ["INVALID_GRANT", "Pick projects from this workspace."],
    [
      "OWNER_NOT_ELIGIBLE",
      "You need to be an active member of this workspace, not a guest.",
    ],
  ] as [AgentErrorCode, string][])(
    "maps %s to a fixed message",
    async (code, message) => {
      h.lib.createAgent.mockRejectedValue(new AgentError(code));
      expect(await createWorkspaceAgent(createInput)).toEqual({
        error: message,
      });
    }
  );

  it("hides unexpected errors behind a generic message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    h.lib.createAgent.mockRejectedValue(
      new Error("connection refused 10.0.0.5")
    );
    expect(await createWorkspaceAgent(createInput)).toEqual({
      error: "Something went wrong. Please try again.",
    });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("updateWorkspaceAgent", () => {
  it("updates, audits agent.updated and refreshes", async () => {
    expect(await updateWorkspaceAgent(updateInput)).toEqual({ ok: true });
    expect(h.lib.updateAgent).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      agentId: "ag1",
      name: "Release Bot 2",
      scope: "read",
      grants: [],
    });
    expect(h.audit.mock.calls[0][0]).toMatchObject({
      action: "agent.updated",
      entityType: "agent",
      entityId: "ag1",
      // The name before and after, so a rename can be traced.
      metadata: {
        workspaceId: "ws-1",
        previousName: "Old Name",
        name: "Release Bot 2",
        scope: "read",
        grantCount: 0,
      },
    });
    expect(h.refresh).toHaveBeenCalledWith("ws-1", PATHS);
  });

  it("maps a lib error", async () => {
    h.lib.updateAgent.mockRejectedValue(new AgentError("NOT_FOUND"));
    expect(await updateWorkspaceAgent(updateInput)).toEqual({
      error: "Agent not found.",
    });
    expect(h.audit).not.toHaveBeenCalled();
  });
});

describe("regenerateAgentToken", () => {
  it("makes the session user the owner and returns the new token once", async () => {
    expect(await regenerateAgentToken(regenInput)).toEqual({
      token: PLAIN,
      prefix: "PLAINTEX",
    });
    expect(h.lib.issueAgentToken).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      agentId: "ag1",
      ownerUserId: "u1",
      expiresInDays: 30,
    });
    const [[entry]] = h.audit.mock.calls;
    expect(entry).toMatchObject({
      action: "agent.token_issued",
      entityType: "agent",
      entityId: "ag1",
      metadata: { workspaceId: "ws-1", ...INFO },
    });
    expect(Object.keys(entry.metadata).join(",").toLowerCase()).not.toMatch(
      /token|hash/u
    );
    expect(JSON.stringify(entry)).not.toContain(PLAIN);
    expect(h.refresh).toHaveBeenCalledWith("ws-1", PATHS);
  });
});

describe("revokeWorkspaceAgentToken", () => {
  it("revokes, audits agent.token_revoked and refreshes", async () => {
    expect(await revokeWorkspaceAgentToken(idsInput)).toEqual({ ok: true });
    expect(h.lib.revokeAgentToken).toHaveBeenCalledWith("ws-1", "ag1");
    expect(h.audit.mock.calls[0][0]).toMatchObject({
      action: "agent.token_revoked",
      entityType: "agent",
      entityId: "ag1",
      metadata: { workspaceId: "ws-1", ...INFO },
    });
    expect(h.refresh).toHaveBeenCalledWith("ws-1", PATHS);
  });
});

describe("deleteWorkspaceAgent", () => {
  it("deletes the stored avatar before the agent row", async () => {
    const order: string[] = [];
    h.lib.getAgentImage.mockResolvedValue("avatars/agents/ag1/a.webp");
    h.storageDelete.mockImplementation(async () => {
      order.push("storage");
    });
    h.lib.deleteAgent.mockImplementation(async () => {
      order.push("row");
      return INFO;
    });

    expect(await deleteWorkspaceAgent(idsInput)).toEqual({ ok: true });

    expect(h.storageDelete).toHaveBeenCalledWith("avatars/agents/ag1/a.webp");
    expect(order).toEqual(["storage", "row"]);
    expect(h.audit.mock.calls[0][0]).toMatchObject({
      action: "agent.deleted",
      entityType: "agent",
      entityId: "ag1",
      // The row is gone for good, so the entry must keep its name.
      metadata: { workspaceId: "ws-1", ...INFO },
    });
    expect(h.refresh).toHaveBeenCalledWith("ws-1", PATHS);
  });

  it("still deletes the agent when storage throws", async () => {
    h.lib.getAgentImage.mockResolvedValue("avatars/agents/ag1/a.webp");
    h.storageDelete.mockRejectedValue(new Error("disk gone"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await deleteWorkspaceAgent(idsInput)).toEqual({ ok: true });
    expect(h.lib.deleteAgent).toHaveBeenCalledWith("ws-1", "ag1");
    spy.mockRestore();
  });

  it("skips storage when the agent has no avatar", async () => {
    expect(await deleteWorkspaceAgent(idsInput)).toEqual({ ok: true });
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.lib.deleteAgent).toHaveBeenCalled();
  });

  it("answers not found for an agent of another workspace", async () => {
    h.lib.getAgentImage.mockRejectedValue(new AgentError("NOT_FOUND"));
    expect(await deleteWorkspaceAgent(idsInput)).toEqual({
      error: "Agent not found.",
    });
    expect(h.lib.deleteAgent).not.toHaveBeenCalled();
  });
});

describe("listWorkspaceAgents", () => {
  it("returns the workspace's agents", async () => {
    h.lib.listAgents.mockResolvedValue([{ id: "ag1" }]);
    expect(await listWorkspaceAgents("ws-1")).toEqual({
      agents: [{ id: "ag1" }],
    });
    expect(h.lib.listAgents).toHaveBeenCalledWith("ws-1");
  });
});
