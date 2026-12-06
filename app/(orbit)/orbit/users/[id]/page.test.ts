import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  order: [] as string[],
  requireAdmin: vi.fn(),
  getOrbitUserDetail: vi.fn(),
}));

class NotFound extends Error {}

vi.mock("next/navigation", () => ({
  notFound: () => {
    h.order.push("notFound");
    throw new NotFound("not-found");
  },
}));
vi.mock("@/lib/authz", () => ({ requireAdmin: h.requireAdmin }));
vi.mock("@/lib/orbit/users", () => ({
  getOrbitUserDetail: h.getOrbitUserDetail,
}));
vi.mock("@/components/orbit/user-actions", () => ({
  UserBanForm: () => null,
  UserDeleteButton: () => null,
  UserPasswordButton: () => null,
  UserRoleForm: () => null,
}));
vi.mock("@/components/orbit/user-impersonate-button", () => ({
  UserImpersonateButton: () => null,
}));

import { OrbitBackLink } from "@/components/orbit/orbit-back-link";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import {
  UserBanForm,
  UserPasswordButton,
  UserRoleForm,
} from "@/components/orbit/user-actions";
import OrbitUserDetailPage from "./page";

type Node = {
  type?: unknown;
  props?: { children?: unknown } & Record<string, unknown>;
};

// Every React element of a rendered tree whose type is `type`. The page is an
// async server component with no hooks, so its returned elements can be walked
// without rendering.
function findAll(node: unknown, type: unknown): Node[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => findAll(child, type));
  }
  if (typeof node !== "object" || node === null) {
    return [];
  }
  const element = node as Node;
  const here = element.type === type ? [element] : [];
  return [...here, ...findAll(element.props?.children, type)];
}

const detail = {
  sessions: [],
  user: {
    banReason: null,
    banned: false,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    email: "ann@example.com",
    emailVerified: true,
    id: "u1",
    name: "Ann",
    role: null,
  },
  workspaces: [],
};

beforeEach(() => {
  h.order.length = 0;
  h.requireAdmin.mockReset();
  h.getOrbitUserDetail.mockReset();
  h.requireAdmin.mockImplementation(async () => {
    h.order.push("requireAdmin");
    return { user: { email: "root@example.com", id: "admin1" } };
  });
  h.getOrbitUserDetail.mockImplementation(async () => {
    h.order.push("getOrbitUserDetail");
    return detail;
  });
});

const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("/orbit/users/[id]", () => {
  it("guards before reading", async () => {
    await OrbitUserDetailPage(params("u1"));
    expect(h.order).toEqual(["requireAdmin", "getOrbitUserDetail"]);
    expect(h.getOrbitUserDetail).toHaveBeenCalledWith("u1");
  });

  it("an unknown id is notFound", async () => {
    h.getOrbitUserDetail.mockImplementation(async () => {
      h.order.push("getOrbitUserDetail");
      return null;
    });
    await expect(OrbitUserDetailPage(params("nope"))).rejects.toBeInstanceOf(
      NotFound
    );
    expect(h.order).toEqual(["requireAdmin", "getOrbitUserDetail", "notFound"]);
  });

  it("shows the email once: as the title, with no description repeating it", async () => {
    h.getOrbitUserDetail.mockResolvedValue({
      ...detail,
      user: { ...detail.user, name: "" },
    });

    const tree = await OrbitUserDetailPage(params("u1"));

    const [header] = findAll(tree, OrbitPageHeader);
    expect(header.props?.title).toBe("ann@example.com");
    expect(header.props?.description).toBeUndefined();
  });

  it("keeps the email as the description when the title is the name", async () => {
    const tree = await OrbitUserDetailPage(params("u1"));

    const [header] = findAll(tree, OrbitPageHeader);
    expect(header.props?.title).toBe("Ann");
    expect(header.props?.description).toBe("ann@example.com");
  });

  it("uses the People eyebrow of the rail and the shared back link", async () => {
    const tree = await OrbitUserDetailPage(params("u1"));

    const [header] = findAll(tree, OrbitPageHeader);
    expect(header.props?.eyebrow).toBe("People");
    const [back] = findAll(tree, OrbitBackLink);
    expect(back.props?.href).toBe("/orbit/users");
    expect(back.props?.children).toBe("Back to users");
  });

  describe("Set password", () => {
    it("is offered for another user who is not banned", async () => {
      const tree = await OrbitUserDetailPage(params("u1"));

      const [button] = findAll(tree, UserPasswordButton);
      expect(button.props).toMatchObject({
        email: "ann@example.com",
        userId: "u1",
      });
    });

    it("is not offered for a banned user, who cannot sign in anyway", async () => {
      h.getOrbitUserDetail.mockResolvedValue({
        ...detail,
        user: { ...detail.user, banned: true },
      });

      const tree = await OrbitUserDetailPage(params("u1"));

      expect(findAll(tree, UserPasswordButton)).toEqual([]);
      // The other controls are still there.
      expect(findAll(tree, UserBanForm)).toHaveLength(1);
    });

    it("is not offered for another admin (demote them first)", async () => {
      h.getOrbitUserDetail.mockResolvedValue({
        ...detail,
        user: { ...detail.user, role: "admin" },
      });

      const tree = await OrbitUserDetailPage(params("u1"));

      expect(findAll(tree, UserPasswordButton)).toEqual([]);
      // The role form is still there, so the admin can be demoted.
      expect(findAll(tree, UserRoleForm)).toHaveLength(1);
    });

    it("is not offered on your own account (use Profile)", async () => {
      h.getOrbitUserDetail.mockResolvedValue({
        ...detail,
        user: { ...detail.user, id: "admin1" },
      });

      const tree = await OrbitUserDetailPage(params("admin1"));

      expect(findAll(tree, UserPasswordButton)).toEqual([]);
    });
  });

  it("a signed-out visitor never reaches the read", async () => {
    h.requireAdmin.mockRejectedValue(new Error("redirect"));
    await expect(OrbitUserDetailPage(params("u1"))).rejects.toThrow("redirect");
    expect(h.getOrbitUserDetail).not.toHaveBeenCalled();
  });
});
