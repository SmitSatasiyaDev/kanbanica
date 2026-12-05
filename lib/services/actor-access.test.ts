import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/permissions", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/permissions")>(
      "@/lib/permissions"
    );
  return {
    hasPermissionLevel: actual.hasPermissionLevel,
    getSpacePermission: vi.fn(),
    canAccessSpace: vi.fn(),
    getAccessibleSpaceIds: vi.fn(),
    getWorkspaceMembership: vi.fn(),
    checkSpaceAccess: vi.fn(),
    requireViewAccess: vi.fn(),
    requireEditAccess: vi.fn(),
  };
});

import {
  canAccessSpace,
  checkSpaceAccess,
  getAccessibleSpaceIds,
  getSpacePermission,
  getWorkspaceMembership,
  requireEditAccess,
  requireViewAccess,
} from "@/lib/permissions";
import type { Actor } from "@/lib/services/actor";
import { webActor } from "@/lib/services/actor";
import {
  actorAccessibleSpaceIds,
  actorCanAccessSpace,
  actorCheckSpaceAccess,
  actorRequireEditAccess,
  actorRequireViewAccess,
  actorSpacePermission,
  actorWorkspaceRole,
  agentMaySee,
  capByAgent,
} from "@/lib/services/actor-access";

const web = webActor({ user: { id: "owner", name: "O", email: "o@x.io" } });

function agentActor(
  grants: Record<string, "view" | "edit" | "full_access">
): Actor {
  return {
    ...web,
    source: "mcp",
    tokenId: "tok",
    workspaceId: "ws-1",
    agent: {
      id: "ag-1",
      name: "Bot",
      image: null,
      workspaceId: "ws-1",
      grants,
    },
  };
}

const permissionFns = [
  getSpacePermission,
  canAccessSpace,
  getAccessibleSpaceIds,
  getWorkspaceMembership,
  checkSpaceAccess,
  requireViewAccess,
  requireEditAccess,
];

beforeEach(() => {
  for (const fn of permissionFns) {
    vi.mocked(fn).mockReset();
  }
});

describe("web actor", () => {
  it("each wrapper calls lib/permissions once with the user id and returns its result", async () => {
    vi.mocked(getSpacePermission).mockResolvedValue("edit");
    vi.mocked(canAccessSpace).mockResolvedValue(true);
    vi.mocked(getAccessibleSpaceIds).mockResolvedValue(["s1", "s2"]);
    vi.mocked(checkSpaceAccess).mockResolvedValue("forbidden");
    vi.mocked(requireViewAccess).mockResolvedValue({ error: "Forbidden" });
    vi.mocked(requireEditAccess).mockResolvedValue(null);

    expect(await actorSpacePermission(web, "ws-1", "s1")).toBe("edit");
    expect(getSpacePermission).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "ws-1",
      "s1"
    );

    expect(await actorCanAccessSpace(web, "ws-1", "s1")).toBe(true);
    expect(canAccessSpace).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "ws-1",
      "s1"
    );

    expect(await actorAccessibleSpaceIds(web, "ws-1", true)).toEqual([
      "s1",
      "s2",
    ]);
    expect(getAccessibleSpaceIds).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "ws-1",
      true
    );

    expect(await actorCheckSpaceAccess(web, "ws-1", "s1", "edit")).toBe(
      "forbidden"
    );
    expect(checkSpaceAccess).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "ws-1",
      "s1",
      "edit"
    );

    expect(await actorRequireViewAccess(web, "ws-1", "s1")).toEqual({
      error: "Forbidden",
    });
    expect(requireViewAccess).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "ws-1",
      "s1"
    );

    expect(await actorRequireEditAccess(web, "ws-1", "s1")).toBeNull();
    expect(requireEditAccess).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "ws-1",
      "s1"
    );
  });

  it("agentMaySee and capByAgent leave a web actor untouched", () => {
    expect(agentMaySee(web, "s1")).toBe(true);
    expect(capByAgent(web, "s1", "edit")).toBe("edit");
    expect(capByAgent(web, "s1", null)).toBeNull();
  });
});

describe("agent actor", () => {
  it("without a grant: not_found / false / null / Forbidden, and lib/permissions is not called", async () => {
    const agent = agentActor({ s2: "full_access" });

    expect(agentMaySee(agent, "s1")).toBe(false);
    expect(capByAgent(agent, "s1", "full_access")).toBeNull();
    expect(await actorSpacePermission(agent, "ws-1", "s1")).toBeNull();
    expect(await actorCanAccessSpace(agent, "ws-1", "s1")).toBe(false);
    expect(await actorCheckSpaceAccess(agent, "ws-1", "s1", "view")).toBe(
      "not_found"
    );
    expect(await actorRequireViewAccess(agent, "ws-1", "s1")).toEqual({
      error: "Forbidden",
    });
    expect(await actorRequireEditAccess(agent, "ws-1", "s1")).toEqual({
      error: "Forbidden",
    });

    for (const fn of permissionFns) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it("a name from Object.prototype is not a grant", async () => {
    const agent = agentActor({});

    expect(agentMaySee(agent, "toString")).toBe(false);
    expect(
      await actorCheckSpaceAccess(agent, "ws-1", "constructor", "view")
    ).toBe("not_found");
  });

  it("view grant caps an Admin owner: view ok, edit forbidden", async () => {
    const agent = agentActor({ s1: "view" });
    vi.mocked(getSpacePermission).mockResolvedValue("full_access");
    vi.mocked(checkSpaceAccess).mockResolvedValue("ok");
    vi.mocked(requireViewAccess).mockResolvedValue(null);
    vi.mocked(requireEditAccess).mockResolvedValue(null);

    expect(await actorSpacePermission(agent, "ws-1", "s1")).toBe("view");
    expect(await actorCheckSpaceAccess(agent, "ws-1", "s1", "view")).toBe("ok");
    expect(await actorCheckSpaceAccess(agent, "ws-1", "s1", "edit")).toBe(
      "forbidden"
    );
    expect(await actorRequireViewAccess(agent, "ws-1", "s1")).toBeNull();
    expect(await actorRequireEditAccess(agent, "ws-1", "s1")).toEqual({
      error: "Forbidden",
    });
  });

  it("full_access grant never exceeds an edit owner", async () => {
    const agent = agentActor({ s1: "full_access" });
    vi.mocked(getSpacePermission).mockResolvedValue("edit");
    vi.mocked(checkSpaceAccess).mockResolvedValue("forbidden");
    vi.mocked(requireEditAccess).mockResolvedValue(null);

    expect(await actorSpacePermission(agent, "ws-1", "s1")).toBe("edit");
    expect(
      await actorCheckSpaceAccess(agent, "ws-1", "s1", "full_access")
    ).toBe("forbidden");
    expect(await actorRequireEditAccess(agent, "ws-1", "s1")).toBeNull();
    expect(getSpacePermission).toHaveBeenCalledWith("owner", "ws-1", "s1");
  });

  it("agent grant on a project the owner can't see is not_found", async () => {
    const agent = agentActor({ s1: "full_access" });
    vi.mocked(canAccessSpace).mockResolvedValue(false);
    vi.mocked(getSpacePermission).mockResolvedValue(null);
    vi.mocked(checkSpaceAccess).mockResolvedValue("not_found");
    vi.mocked(requireViewAccess).mockResolvedValue({ error: "Forbidden" });

    expect(await actorCanAccessSpace(agent, "ws-1", "s1")).toBe(false);
    expect(await actorSpacePermission(agent, "ws-1", "s1")).toBeNull();
    expect(await actorCheckSpaceAccess(agent, "ws-1", "s1", "view")).toBe(
      "not_found"
    );
    expect(await actorRequireViewAccess(agent, "ws-1", "s1")).toEqual({
      error: "Forbidden",
    });
  });

  it("public project, owner without a row: view ok, edit forbidden even with an edit grant", async () => {
    const agent = agentActor({ s1: "edit" });
    vi.mocked(canAccessSpace).mockResolvedValue(true);
    vi.mocked(getSpacePermission).mockResolvedValue(null);
    vi.mocked(checkSpaceAccess).mockImplementation(async (_u, _w, _s, min) =>
      min === "view" ? "ok" : "forbidden"
    );
    vi.mocked(requireViewAccess).mockResolvedValue(null);
    vi.mocked(requireEditAccess).mockResolvedValue({ error: "Forbidden" });

    expect(await actorCanAccessSpace(agent, "ws-1", "s1")).toBe(true);
    expect(await actorCheckSpaceAccess(agent, "ws-1", "s1", "view")).toBe("ok");
    expect(await actorCheckSpaceAccess(agent, "ws-1", "s1", "edit")).toBe(
      "forbidden"
    );
    expect(await actorRequireEditAccess(agent, "ws-1", "s1")).toEqual({
      error: "Forbidden",
    });
  });

  it("accessible ids are the owner's ids that have a grant", async () => {
    const agent = agentActor({ s2: "view", s4: "edit" });
    vi.mocked(getAccessibleSpaceIds).mockResolvedValue(["s1", "s2", "s3"]);

    expect(await actorAccessibleSpaceIds(agent, "ws-1")).toEqual(["s2"]);
    expect(getAccessibleSpaceIds).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "ws-1"
    );
  });
});

describe("actorWorkspaceRole", () => {
  const member = (role: "OWNER" | "ADMIN" | "MEMBER" | "GUEST") =>
    ({ role, status: "ACTIVE" }) as never;

  it("actorWorkspaceRole returns the role for a web actor", async () => {
    vi.mocked(getWorkspaceMembership).mockResolvedValue(member("ADMIN"));

    expect(await actorWorkspaceRole(web, "ws-1")).toBe("ADMIN");
    expect(getWorkspaceMembership).toHaveBeenCalledExactlyOnceWith(
      "owner",
      "ws-1"
    );
  });

  it("returns the role for a token actor inside its workspace restriction", async () => {
    vi.mocked(getWorkspaceMembership).mockResolvedValue(member("MEMBER"));
    const token: Actor = {
      ...web,
      source: "mcp",
      tokenId: "tok",
      workspaceId: "ws-1",
    };

    expect(await actorWorkspaceRole(token, "ws-1")).toBe("MEMBER");
  });

  it("is null for a user who is not an active member", async () => {
    // getWorkspaceMembership only returns ACTIVE rows; an INVITED or missing
    // row comes back as null.
    vi.mocked(getWorkspaceMembership).mockResolvedValue(null as never);

    expect(await actorWorkspaceRole(web, "ws-1")).toBeNull();
  });

  it("is null for an agent and for a session, with no membership lookup", async () => {
    vi.mocked(getWorkspaceMembership).mockResolvedValue(member("OWNER"));

    expect(await actorWorkspaceRole(agentActor({ s1: "edit" }), "ws-1")).toBeNull();
    const session: Actor = {
      ...web,
      source: "mcp",
      tokenId: "tok",
      workspaceId: "ws-1",
      session: {
        id: "se-1",
        name: "Session",
        label: null,
        parentAgentId: null,
        hasWritten: false,
      },
    };
    expect(await actorWorkspaceRole(session, "ws-1")).toBeNull();
    expect(getWorkspaceMembership).not.toHaveBeenCalled();
  });

  it("is null outside the token's workspace", async () => {
    vi.mocked(getWorkspaceMembership).mockResolvedValue(member("OWNER"));
    const token: Actor = {
      ...web,
      source: "mcp",
      tokenId: "tok",
      workspaceId: "ws-1",
    };

    expect(await actorWorkspaceRole(token, "ws-2")).toBeNull();
    expect(getWorkspaceMembership).not.toHaveBeenCalled();
  });
});
