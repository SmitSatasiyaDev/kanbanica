import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  eq: vi.fn(),
  and: vi.fn(),
  inArray: vi.fn(),
}));

vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (orig) =>
  (await import("@/test/authz-mock")).taskContextMock(orig)
);
// Record the conditions the code builds; the real builders still run.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.and.mockImplementation(actual.and);
  h.inArray.mockImplementation(actual.inArray);
  return { ...actual, eq: h.eq, and: h.and, inArray: h.inArray };
});

import { task } from "@/db/schema";
import { db } from "@/lib/db";
import {
  authorizeList,
  authorizeStatus,
  authorizeTask,
  deniedError,
  resolveChannelContext,
  resolveChecklistContext,
  resolveChecklistItemContext,
  resolveDependencyContext,
  resolveListContext,
  resolveSpaceContext,
  resolveSprintContext,
  resolveStatusContext,
  resolveTagContext,
  taskIdsInSpace,
} from "@/lib/services/resource-context";
import { effectiveTaskSpaceId } from "@/lib/services/task-context";
import {
  authz,
  channelRow,
  dbState,
  itemRow,
  listRow,
  spaceRow,
  sprintRow,
  statusRow,
  tagRow,
  taskCtx,
} from "@/test/authz-mock";

beforeEach(() => {
  authz.reset();
  dbState.reset();
  h.eq.mockClear();
  h.and.mockClear();
  h.inArray.mockClear();
});

// The value a recorded builder call returned for the first call whose
// arguments match.
function builtBy(
  fn: { mock: { calls: unknown[][]; results: { value: unknown }[] } },
  match: (args: unknown[]) => boolean
) {
  const i = fn.mock.calls.findIndex(match);
  return i === -1 ? undefined : fn.mock.results[i].value;
}

describe("resolvers", () => {
  it("resolveListContext: derives space and workspace from the row", async () => {
    dbState.selectQueue.push([listRow()]);
    expect(await resolveListContext("list-V")).toEqual({
      listId: "list-V",
      spaceId: "space-V",
      workspaceId: "ws-2",
      isArchived: false,
      spaceIsArchived: false,
    });
  });

  it("resolveListContext: returns archived lists with the flag set", async () => {
    dbState.selectQueue.push([listRow({ isArchived: true })]);
    expect(await resolveListContext("list-V")).toMatchObject({
      isArchived: true,
    });
  });

  it.each([
    ["resolveSpaceContext", () => resolveSpaceContext("space-V"), spaceRow],
    ["resolveListContext", () => resolveListContext("list-V"), listRow],
    ["resolveStatusContext", () => resolveStatusContext("status-V"), statusRow],
    ["resolveSprintContext", () => resolveSprintContext("sprint-V"), sprintRow],
    ["resolveTagContext", () => resolveTagContext("tag-V"), tagRow],
    [
      "resolveChannelContext",
      () => resolveChannelContext("ch-V"),
      channelRow,
    ],
  ] as const)(
    "resolvers: non-ACTIVE workspace resolves to null (%s)",
    async (_name, resolve, row) => {
      dbState.selectQueue.push([row({ workspaceStatus: "DELETING" })]);
      expect(await resolve()).toBeNull();
    }
  );

  it.each([
    ["resolveSpaceContext", () => resolveSpaceContext("x")],
    ["resolveListContext", () => resolveListContext("x")],
    ["resolveStatusContext", () => resolveStatusContext("x")],
    ["resolveSprintContext", () => resolveSprintContext("x")],
    ["resolveTagContext", () => resolveTagContext("x")],
    ["resolveChannelContext", () => resolveChannelContext("x")],
    ["resolveChecklistContext", () => resolveChecklistContext("x")],
    ["resolveChecklistItemContext", () => resolveChecklistItemContext("x")],
    ["resolveDependencyContext", () => resolveDependencyContext("x")],
  ] as const)(
    "resolvers: missing row resolves to null (%s)",
    async (_name, resolve) => {
      authz.resolveTaskContext.mockResolvedValue(null);
      expect(await resolve()).toBeNull();
    }
  );

  it("resolveTagContext: returns only the tag fields for an ACTIVE workspace", async () => {
    dbState.selectQueue.push([tagRow()]);
    expect(await resolveTagContext("tag-V")).toEqual({
      tagId: "tag-V",
      workspaceId: "ws-2",
      name: "urgent",
    });
  });

  it("resolveChannelContext: returns only the channel fields for an ACTIVE workspace", async () => {
    dbState.selectQueue.push([channelRow()]);
    expect(await resolveChannelContext("ch-V")).toEqual({
      channelId: "ch-V",
      workspaceId: "ws-2",
    });
  });

  it("resolveChecklistItemContext: goes item to task context", async () => {
    dbState.selectQueue.push([itemRow()]);
    authz.resolveTaskContext.mockResolvedValue(taskCtx());
    expect(await resolveChecklistItemContext("item-V")).toEqual({
      ...taskCtx(),
      checklistId: "cl-V",
      itemId: "item-V",
      isChecked: false,
    });
    expect(authz.resolveTaskContext).toHaveBeenCalledWith("task-V");
  });
});

describe("authorizers", () => {
  it("authorizeList: OWNER of ws-1 is not_found on a ws-2 list", async () => {
    authz.memberships = { "ws-1": "OWNER" };
    authz.perms = { "ws-1/space-A": "full_access" };
    dbState.selectQueue.push([listRow()]);
    expect(await authorizeList("u1", "list-V", "edit")).toEqual({
      denied: "not_found",
    });
  });

  it("authorizeList: owner of the list's workspace gets the ctx", async () => {
    authz.perms = { "ws-2/space-V": "full_access" };
    dbState.selectQueue.push([listRow()]);
    expect(await authorizeList("u1", "list-V", "full_access")).toEqual({
      ctx: {
        listId: "list-V",
        spaceId: "space-V",
        workspaceId: "ws-2",
        isArchived: false,
        spaceIsArchived: false,
      },
    });
  });

  it("authorizeTask: guest with edit on space-A is not_found for task-B in private space-B", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    authz.perms = { "ws-1/space-A": "edit" };
    authz.resolveTaskContext.mockResolvedValue(
      taskCtx({ workspaceId: "ws-1", spaceId: "space-B", taskId: "task-B" })
    );
    expect(await authorizeTask("u1", "task-B", "edit")).toEqual({
      denied: "not_found",
    });
    expect(authz.resolveTaskContext).toHaveBeenCalledWith("task-B");
  });

  it("authorizeStatus: view-only is forbidden for edit", async () => {
    authz.perms = { "ws-2/space-V": "view" };
    dbState.selectQueue.push([statusRow()]);
    expect(await authorizeStatus("u1", "status-V", "edit")).toEqual({
      denied: "forbidden",
    });
  });
});

describe("helpers", () => {
  it("taskIdsInSpace: empty input issues no query", async () => {
    expect(await taskIdsInSpace([], "space-V")).toEqual([]);
    expect(db.select).not.toHaveBeenCalled();
  });

  it("taskIdsInSpace: the query is bound to the space, the task ids and the Trash filter", async () => {
    dbState.selectQueue.push([{ id: "t1" }]);

    expect(await taskIdsInSpace(["t1", "t2"], "space-V")).toEqual(["t1"]);

    const inSpace = builtBy(
      h.eq,
      (a) => a[0] === effectiveTaskSpaceId && a[1] === "space-V"
    );
    const inIds = builtBy(
      h.inArray,
      (a) =>
        a[0] === task.id &&
        Array.isArray(a[1]) &&
        a[1].join() === ["t1", "t2"].join()
    );
    expect(inSpace).toBeDefined();
    expect(inIds).toBeDefined();
    // One and() of exactly: the ids filter, the space filter and notDeleted().
    expect(
      h.and.mock.calls.some(
        (args: unknown[]) =>
          args.length === 3 && args.includes(inSpace) && args.includes(inIds)
      )
    ).toBe(true);
  });

  it("deniedError: maps both reasons", () => {
    const messages = { notFound: "List not found", forbidden: "Nope" };
    expect(deniedError({ denied: "forbidden" }, messages)).toEqual({
      error: "Nope",
    });
    expect(deniedError({ denied: "not_found" }, messages)).toEqual({
      error: "List not found",
    });
  });
});
