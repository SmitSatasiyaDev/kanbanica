import { beforeEach, describe, expect, it, vi } from "vitest";

// The first project of a new workspace seeds its own statuses (onboarding has
// its own copy of the defaults). They must carry roles like every other new
// list, or new workspaces start with a board the role readers can't use.

const h = vi.hoisted(() => ({ getSession: vi.fn(), redirect: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ get: () => undefined })),
}));
vi.mock("next/navigation", () => ({ redirect: h.redirect }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import { createOnboardingSpace } from "@/app/actions/onboarding";
import { listStatus } from "@/db/schema";
import { authz, dbState } from "@/test/authz-mock";

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.redirect.mockReset();
  h.getSession.mockReset();
  h.getSession.mockResolvedValue({
    user: { id: "u1", name: "Dana", email: "d@x.io" },
  });
  authz.memberships = { "ws-1": "OWNER" };
});

describe("createOnboardingSpace", () => {
  it("seeds the first project's statuses with roles", async () => {
    // The workspace already has a task, so no sample task is created.
    dbState.selectQueue.push([{ value: 1 }]);

    const res = await createOnboardingSpace({
      workspaceId: "ws-1",
      name: "First project",
    });

    expect(res).toBeUndefined();
    const statusW = dbState.writes.find((w) => w.table === listStatus);
    const rows = statusW?.args[1] as Record<string, unknown>[];
    expect(rows.map((r) => [r.name, r.type, r.role])).toEqual([
      ["Todo", "OPEN", "todo"],
      ["In Progress", "ACTIVE", "in_progress"],
      ["Review", "ACTIVE", "in_review"],
      ["Done", "CLOSED", "done"],
    ]);
  });

  it("keeps the onboarding colors and order", async () => {
    dbState.selectQueue.push([{ value: 1 }]);

    await createOnboardingSpace({ workspaceId: "ws-1", name: "First project" });

    const statusW = dbState.writes.find((w) => w.table === listStatus);
    const rows = statusW?.args[1] as Record<string, unknown>[];
    expect(rows.map((r) => [r.color, r.orderIndex])).toEqual([
      ["#9CA3AF", 0],
      ["#3B82F6", 1],
      ["#8B5CF6", 2],
      ["#22C55E", 3],
    ]);
  });
});
