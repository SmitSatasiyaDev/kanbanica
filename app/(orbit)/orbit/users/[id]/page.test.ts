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
  UserRoleForm: () => null,
}));
vi.mock("@/components/orbit/user-impersonate-button", () => ({
  UserImpersonateButton: () => null,
}));

import OrbitUserDetailPage from "./page";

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

  it("a signed-out visitor never reaches the read", async () => {
    h.requireAdmin.mockRejectedValue(new Error("redirect"));
    await expect(OrbitUserDetailPage(params("u1"))).rejects.toThrow(
      "redirect"
    );
    expect(h.getOrbitUserDetail).not.toHaveBeenCalled();
  });
});
