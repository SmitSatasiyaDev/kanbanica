import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import { getAccessibleSpaceIds } from "@/lib/permissions";
import { getPinnedTasks } from "@/server/pinned-task";
import { authz, dbState } from "@/test/authz-mock";

const pin = (
  id: string,
  spaceId: string | null,
  taskSpaceId: string | null
) => ({
  id,
  taskId: `task-${id}`,
  taskTitle: `T-${id}`,
  listId: spaceId ? `list-${id}` : null,
  listName: spaceId ? `List ${id}` : null,
  spaceId,
  taskSpaceId,
  spaceName: spaceId ? `Space ${spaceId}` : null,
  orderIndex: 1000,
  pinnedAt: new Date("2026-01-01T00:00:00Z"),
});

beforeEach(() => {
  dbState.reset();
  authz.reset();
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/space-A": "view", "ws-1/space-Arch": "view" };
  authz.spaces = { "space-B": "ws-1" };
  authz.archived = ["space-Arch"];
});

describe("getPinnedTasks", () => {
  it("keeps accessible, archived-accessible and listless pins", async () => {
    dbState.selectQueue = [
      [
        pin("p1", "space-A", "space-A"),
        pin("p2", "space-B", "space-B"),
        pin("p3", null, "space-A"),
        pin("p4", "space-Arch", "space-Arch"),
        pin("p5", null, null),
      ],
    ];

    const { pinnedTasks } = await getPinnedTasks("u1", "ws-1");

    expect(pinnedTasks.map((p) => p.id)).toEqual(["p1", "p3", "p4"]);
    expect(pinnedTasks.find((p) => p.id === "p3")?.spaceId).toBeNull();
  });

  it("asks for active and archived spaces of this workspace", async () => {
    dbState.selectQueue = [[pin("p1", "space-A", "space-A")]];

    await getPinnedTasks("u1", "ws-1");

    expect(getAccessibleSpaceIds).toHaveBeenCalledWith("u1", "ws-1");
    expect(getAccessibleSpaceIds).toHaveBeenCalledWith("u1", "ws-1", true);
  });

  it("no pins: no permission lookups", async () => {
    dbState.selectQueue = [[]];

    const { pinnedTasks } = await getPinnedTasks("u1", "ws-1");

    expect(pinnedTasks).toEqual([]);
    expect(getAccessibleSpaceIds).not.toHaveBeenCalled();
  });
});
