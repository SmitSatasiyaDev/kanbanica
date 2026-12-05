import { beforeEach, describe, expect, it, vi } from "vitest";
import { authz, dbState } from "@/test/authz-mock";
import {
  canManageListSettings,
  requireAgentsPage,
  requireListSettingsPage,
  requireSpaceSettingsPage,
  requireWorkspaceAdminPage,
} from "./page-guards";

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/lib/integration-settings", () => ({ isMcpEnabled: vi.fn() }));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);

import { auth } from "@/lib/auth";
import { isMcpEnabled } from "@/lib/integration-settings";

const getSession = auth.api.getSession as unknown as ReturnType<typeof vi.fn>;

const mcpEnabled = isMcpEnabled as unknown as ReturnType<typeof vi.fn>;

const SESSION = { user: { id: "user-1" } };

function signedIn() {
  getSession.mockResolvedValue(SESSION);
}

beforeEach(() => {
  authz.reset();
  dbState.reset();
  getSession.mockReset();
  mcpEnabled.mockReset();
  mcpEnabled.mockResolvedValue(true);
});

describe("requireWorkspaceAdminPage", () => {
  it("requireWorkspaceAdminPage: no session redirects to /login", async () => {
    getSession.mockResolvedValue(null);
    await expect(requireWorkspaceAdminPage("ws-1")).rejects.toThrow(
      "REDIRECT:/login"
    );
  });

  it("requireWorkspaceAdminPage: MEMBER redirects to the workspace home", async () => {
    signedIn();
    authz.memberships = { "ws-1": "MEMBER" };
    await expect(requireWorkspaceAdminPage("ws-1")).rejects.toThrow(
      "REDIRECT:/ws-1"
    );
  });

  it("requireWorkspaceAdminPage: non-member redirects to the workspace home", async () => {
    signedIn();
    await expect(requireWorkspaceAdminPage("ws-1")).rejects.toThrow(
      "REDIRECT:/ws-1"
    );
  });

  it("requireWorkspaceAdminPage: ADMIN passes", async () => {
    signedIn();
    authz.memberships = { "ws-1": "ADMIN" };
    await expect(requireWorkspaceAdminPage("ws-1")).resolves.toEqual({
      userId: "user-1",
      role: "ADMIN",
      session: SESSION,
    });
  });

  it("requireWorkspaceAdminPage: reads the session once and hands it back", async () => {
    signedIn();
    authz.memberships = { "ws-1": "OWNER" };
    const result = await requireWorkspaceAdminPage("ws-1");
    expect(result.session).toBe(SESSION);
    expect(getSession).toHaveBeenCalledTimes(1);
  });
});

describe("requireListSettingsPage", () => {
  it("requireListSettingsPage: no session redirects to /login", async () => {
    getSession.mockResolvedValue(null);
    await expect(
      requireListSettingsPage("ws-1", "space-A", "list-A")
    ).rejects.toThrow("REDIRECT:/login");
  });

  it("requireListSettingsPage: edit-only redirects to the list", async () => {
    signedIn();
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "edit" };
    await expect(
      requireListSettingsPage("ws-1", "space-A", "list-A")
    ).rejects.toThrow("REDIRECT:/ws-1/space-A/list/list-A");
  });

  it("requireListSettingsPage: full access passes", async () => {
    signedIn();
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "full_access" };
    await expect(
      requireListSettingsPage("ws-1", "space-A", "list-A")
    ).resolves.toEqual({ userId: "user-1" });
  });

  it("requireListSettingsPage: OWNER of ws-1 is redirected for a ws-2 space", async () => {
    signedIn();
    authz.memberships = { "ws-1": "OWNER" };
    authz.spaces = { "space-V": "ws-2" };
    await expect(
      requireListSettingsPage("ws-1", "space-V", "list-V")
    ).rejects.toThrow("REDIRECT:/ws-1/space-V/list/list-V");
  });
});

// Mirrors app/(app)/[workspaceId]/[spaceId]/settings/layout.tsx.
describe("requireSpaceSettingsPage", () => {
  it("requireSpaceSettingsPage: no session redirects to /login", async () => {
    getSession.mockResolvedValue(null);
    await expect(
      requireSpaceSettingsPage("ws-1", "space-A")
    ).rejects.toThrow("REDIRECT:/login");
  });

  it("requireSpaceSettingsPage: non-member of the workspace gets not found", async () => {
    signedIn();
    await expect(
      requireSpaceSettingsPage("ws-1", "space-A")
    ).rejects.toThrow("NOT_FOUND");
  });

  it("requireSpaceSettingsPage: edit-only redirects to the workspace home", async () => {
    signedIn();
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "edit" };
    await expect(
      requireSpaceSettingsPage("ws-1", "space-A")
    ).rejects.toThrow("REDIRECT:/ws-1");
  });

  it("requireSpaceSettingsPage: a MEMBER with no access redirects to the workspace home", async () => {
    signedIn();
    authz.memberships = { "ws-1": "MEMBER" };
    authz.spaces = { "space-A": "ws-1" };
    await expect(
      requireSpaceSettingsPage("ws-1", "space-A")
    ).rejects.toThrow("REDIRECT:/ws-1");
  });

  it("requireSpaceSettingsPage: OWNER of ws-1 gets not found for a ws-2 space", async () => {
    signedIn();
    authz.memberships = { "ws-1": "OWNER" };
    authz.spaces = { "space-V": "ws-2" };
    await expect(
      requireSpaceSettingsPage("ws-1", "space-V")
    ).rejects.toThrow("NOT_FOUND");
  });

  it("requireSpaceSettingsPage: full access passes", async () => {
    signedIn();
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "full_access" };
    await expect(requireSpaceSettingsPage("ws-1", "space-A")).resolves.toEqual({
      userId: "user-1",
      session: SESSION,
    });
  });

  it("requireSpaceSettingsPage: OWNER of the space's workspace passes", async () => {
    signedIn();
    authz.memberships = { "ws-1": "OWNER" };
    authz.spaces = { "space-A": "ws-1" };
    await expect(requireSpaceSettingsPage("ws-1", "space-A")).resolves.toEqual({
      userId: "user-1",
      session: SESSION,
    });
  });

  it("requireSpaceSettingsPage: reads the session once and hands it back", async () => {
    signedIn();
    authz.memberships = { "ws-1": "OWNER" };
    authz.spaces = { "space-A": "ws-1" };
    const result = await requireSpaceSettingsPage("ws-1", "space-A");
    expect(result.session).toBe(SESSION);
    expect(getSession).toHaveBeenCalledTimes(1);
  });
});

describe("canManageListSettings", () => {
  it("is true only for full access", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "edit", "ws-1/space-B": "full_access" };
    await expect(canManageListSettings("user-1", "ws-1", "space-A")).resolves.toBe(
      false
    );
    await expect(canManageListSettings("user-1", "ws-1", "space-B")).resolves.toBe(
      true
    );
  });
});

describe("requireAgentsPage", () => {
  it("requireAgentsPage: no session redirects to /login", async () => {
    getSession.mockResolvedValue(null);
    await expect(requireAgentsPage("ws-1")).rejects.toThrow("REDIRECT:/login");
  });

  it("requireAgentsPage: MCP off is not found", async () => {
    signedIn();
    authz.memberships = { "ws-1": "OWNER" };
    mcpEnabled.mockResolvedValue(false);
    await expect(requireAgentsPage("ws-1")).rejects.toThrow("NOT_FOUND");
  });

  it("requireAgentsPage: MCP off and not a member is not found, not a redirect that confirms the workspace exists", async () => {
    signedIn();
    mcpEnabled.mockResolvedValue(false);
    await expect(requireAgentsPage("ws-1")).rejects.toThrow("NOT_FOUND");
  });

  it("requireAgentsPage: GUEST redirects to the workspace home", async () => {
    signedIn();
    authz.memberships = { "ws-1": "GUEST" };
    await expect(requireAgentsPage("ws-1")).rejects.toThrow("REDIRECT:/ws-1");
  });

  it("requireAgentsPage: non-member redirects to the workspace home", async () => {
    signedIn();
    await expect(requireAgentsPage("ws-1")).rejects.toThrow("REDIRECT:/ws-1");
  });

  it.each(["OWNER", "ADMIN", "MEMBER"] as const)(
    "requireAgentsPage: %s gets in",
    async (role) => {
      signedIn();
      authz.memberships = { "ws-1": role };
      await expect(requireAgentsPage("ws-1")).resolves.toEqual({
        userId: "user-1",
      });
    }
  );
});
