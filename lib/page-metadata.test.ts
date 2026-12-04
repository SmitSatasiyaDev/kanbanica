import { beforeEach, describe, expect, it, vi } from "vitest";

// generateMetadata runs outside the layouts' guards, so every title helper
// must return null (and read nothing) unless the caller may see the resource.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  eq: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (orig) =>
  (await import("@/test/authz-mock")).taskContextMock(orig)
);
// Record the conditions the helpers build; the real builder still runs.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  return { ...actual, eq: h.eq };
});

import { list, space, sprint } from "@/db/schema";
import { db } from "@/lib/db";
import {
  listPageTitle,
  spacePageTitle,
  spaceSettingsTitle,
  sprintPageTitle,
  taskPageTitle,
} from "@/lib/page-metadata";
import { authz, dbState, taskCtx } from "@/test/authz-mock";

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.eq.mockClear();
  h.getSession.mockReset();
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/space-A": "view" };
  authz.spaces = { "space-P": "ws-1" };
});

const eqCalled = (column: unknown, value: unknown) =>
  h.eq.mock.calls.some((c: unknown[]) => c[0] === column && c[1] === value);

describe("page title helpers", () => {
  it("no session: every helper returns null without a query", async () => {
    h.getSession.mockResolvedValue(null);
    dbState.selectQueue = [[{ name: "Alpha" }], [{ name: "Alpha" }]];

    expect(await spacePageTitle("ws-1", "space-A")).toBeNull();
    expect(await listPageTitle("ws-1", "space-A", "list-1")).toBeNull();
    expect(await sprintPageTitle("ws-1", "space-A", "sprint-1")).toBeNull();
    expect(await taskPageTitle("ws-1", "task-1")).toBeNull();
    expect(await spaceSettingsTitle("ws-1", "space-A")).toBeNull();
    expect(db.select).not.toHaveBeenCalled();
    expect(authz.resolveTaskContext).not.toHaveBeenCalled();
  });

  it("spacePageTitle: hidden space gives null without a query", async () => {
    dbState.selectQueue = [[{ name: "Secret" }]];

    expect(await spacePageTitle("ws-1", "space-P")).toBeNull();
    expect(db.select).not.toHaveBeenCalled();
  });

  it("spacePageTitle: visible space", async () => {
    dbState.selectQueue = [[{ name: "Alpha" }]];

    expect(await spacePageTitle("ws-1", "space-A")).toBe("Alpha");
    expect(eqCalled(space.id, "space-A")).toBe(true);
    expect(eqCalled(space.workspaceId, "ws-1")).toBe(true);
  });

  it("listPageTitle: binds the list to the space", async () => {
    dbState.selectQueue = [[{ name: "Backlog" }], [{ name: "Alpha" }]];

    expect(await listPageTitle("ws-1", "space-A", "list-1")).toBe(
      "Backlog · Alpha"
    );
    expect(eqCalled(list.id, "list-1")).toBe(true);
    expect(eqCalled(list.spaceId, "space-A")).toBe(true);
  });

  it("listPageTitle: hidden space gives null without a query", async () => {
    dbState.selectQueue = [[{ name: "Backlog" }], [{ name: "Secret" }]];

    expect(await listPageTitle("ws-1", "space-P", "list-1")).toBeNull();
    expect(db.select).not.toHaveBeenCalled();
  });

  it("sprintPageTitle: binds the sprint to the space", async () => {
    dbState.selectQueue = [[{ name: "Sprint 3" }], [{ name: "Alpha" }]];

    expect(await sprintPageTitle("ws-1", "space-A", "sprint-1")).toBe(
      "Sprint 3 · Alpha"
    );
    expect(eqCalled(sprint.id, "sprint-1")).toBe(true);
    expect(eqCalled(sprint.spaceId, "space-A")).toBe(true);
  });

  it("sprintPageTitle: hidden space gives null without a query", async () => {
    dbState.selectQueue = [[{ name: "Sprint 3" }], [{ name: "Secret" }]];

    expect(await sprintPageTitle("ws-1", "space-P", "sprint-1")).toBeNull();
    expect(db.select).not.toHaveBeenCalled();
  });

  it("taskPageTitle: returns the title of a visible task", async () => {
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({
        workspaceId: "ws-1",
        spaceId: "space-A",
        title: "Fix login",
      })
    );

    expect(await taskPageTitle("ws-1", "task-1")).toBe("Fix login");
  });

  it("taskPageTitle: a task of another workspace gives null", async () => {
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ workspaceId: "ws-2", spaceId: "space-A", title: "Other" })
    );

    expect(await taskPageTitle("ws-1", "task-1")).toBeNull();
  });

  it("taskPageTitle: a task in a hidden space gives null", async () => {
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ workspaceId: "ws-1", spaceId: "space-P", title: "Secret" })
    );

    expect(await taskPageTitle("ws-1", "task-1")).toBeNull();
  });

  it("spaceSettingsTitle: full access sees the space name", async () => {
    authz.perms = { "ws-1/space-A": "full_access" };
    dbState.selectQueue = [[{ name: "Alpha" }]];

    expect(await spaceSettingsTitle("ws-1", "space-A")).toBe(
      "Alpha · Settings"
    );
    expect(eqCalled(space.workspaceId, "ws-1")).toBe(true);
  });

  it("spaceSettingsTitle: edit access gives null without a query", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue = [[{ name: "Alpha" }]];

    expect(await spaceSettingsTitle("ws-1", "space-A")).toBeNull();
    expect(db.select).not.toHaveBeenCalled();
  });
});
