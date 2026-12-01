import { beforeEach, describe, expect, it, vi } from "vitest";

// The shared authz mock must agree with the real rules in lib/permissions.ts,
// or tests built on it pass where production denies.

vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import {
  canAccessSpace,
  checkSpaceAccess,
  getAccessibleSpaceIds,
  getSpacePermission,
  getWorkspaceMembership,
  requireSpacePermission,
  requireViewAccess,
} from "@/lib/permissions";
import { authz, dbState } from "@/test/authz-mock";

beforeEach(() => {
  authz.reset();
  dbState.reset();
});

describe("archived spaces", () => {
  it("are hidden from view checks, even for an OWNER", async () => {
    authz.memberships = { "ws-1": "OWNER" };
    authz.spaces = { s1: "ws-1" };
    authz.archived = ["s1"];
    expect(await canAccessSpace("u1", "ws-1", "s1")).toBe(false);
    expect(await requireViewAccess("u1", "ws-1", "s1")).toEqual({
      error: "Forbidden",
    });
    // getSpacePermission ignores the archive flag, as the real one does.
    expect(await getSpacePermission("u1", "ws-1", "s1")).toBe("full_access");
    expect(await checkSpaceAccess("u1", "ws-1", "s1", "view")).toBe("ok");
  });

  it("are not_found for a public-space member without a perm", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.visible = ["ws-1/s1"];
    authz.archived = ["s1"];
    expect(await checkSpaceAccess("u1", "ws-1", "s1", "view")).toBe(
      "not_found"
    );
  });

  it("getAccessibleSpaceIds honours archivedOnly", async () => {
    authz.memberships = { "ws-1": "OWNER" };
    authz.spaces = { s1: "ws-1", s2: "ws-1", s3: "ws-2" };
    authz.archived = ["s2"];
    expect(await getAccessibleSpaceIds("u1", "ws-1")).toEqual(["s1"]);
    expect(await getAccessibleSpaceIds("u1", "ws-1", true)).toEqual(["s2"]);
  });
});

describe("memberships and perms", () => {
  it("OWNER beats an explicit view perm", async () => {
    authz.memberships = { "ws-1": "OWNER" };
    authz.perms = { "ws-1/s1": "view" };
    expect(await getSpacePermission("u1", "ws-1", "s1")).toBe("full_access");
    expect(await checkSpaceAccess("u1", "ws-1", "s1", "edit")).toBe("ok");
  });

  it("perms imply a MEMBER membership in that workspace only", async () => {
    authz.perms = { "ws-2/s1": "edit" };
    expect(await getWorkspaceMembership("u1", "ws-2")).toMatchObject({
      role: "MEMBER",
    });
    expect(await getWorkspaceMembership("u1", "ws-3")).toBeNull();
  });

  it("an explicit membership wins over the implied one", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    authz.perms = { "ws-1/s1": "view" };
    expect(await getWorkspaceMembership("u1", "ws-1")).toMatchObject({
      role: "GUEST",
    });
  });

  it("a GUEST does not see public spaces without a perm", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    authz.visible = ["ws-1/s1"];
    expect(await canAccessSpace("u1", "ws-1", "s1")).toBe(false);
  });

  it("requireSpacePermission: public space without a perm is 403, private is 404", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.visible = ["ws-1/pub"];
    authz.spaces = { priv: "ws-1" };
    expect(await requireSpacePermission("u1", "ws-1", "pub", "edit")).toEqual({
      error: "Forbidden",
      status: 403,
    });
    expect(await requireSpacePermission("u1", "ws-1", "priv", "view")).toEqual(
      { error: "Not found", status: 404 }
    );
  });
});

describe("reset", () => {
  it("clears permission mock calls and pending overrides", async () => {
    authz.perms = { "ws-1/s1": "edit" };
    await getSpacePermission("u1", "ws-1", "s1");
    vi.mocked(getSpacePermission).mockResolvedValueOnce("view");
    authz.reset();
    authz.perms = { "ws-1/s1": "edit" };
    expect(getSpacePermission).not.toHaveBeenCalled();
    expect(await getSpacePermission("u1", "ws-1", "s1")).toBe("edit");
  });
});
