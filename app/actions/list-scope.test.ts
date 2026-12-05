import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  eq: vi.fn(),
  and: vi.fn(),
  inArray: vi.fn(),
}));

// Record the conditions the actions build; the real builders still run. The
// shared db mock never evaluates WHERE, so SQL-only guards are asserted here.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.and.mockImplementation(actual.and);
  h.inArray.mockImplementation(actual.inArray);
  return { ...actual, eq: h.eq, and: h.and, inArray: h.inArray };
});

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn(async () => ({ user: { id: "u1" } })) } },
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/services/task-context", async (orig) =>
  (await import("@/test/authz-mock")).taskContextMock(orig)
);
vi.mock("@/lib/trash", () => ({ deleteStorageForTasks: vi.fn() }));
vi.mock("@/lib/workspace-limits", () => ({ requireTaskCapacity: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/user-timezone", () => ({
  getUserToday: vi.fn(async () => "2026-01-01"),
}));

import {
  archiveList,
  createList,
  createListStatus,
  deleteList,
  deleteListStatus,
  duplicateList,
  getListStatuses,
  getListTaskCounts,
  getWorkspaceLists,
  reorderListStatuses,
  unarchiveList,
  updateList,
  updateListStatus,
} from "@/app/actions/list";
import { getFilteredTasks } from "@/app/actions/search";
import { listStatus, space } from "@/db/schema";
import { db } from "@/lib/db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import { deleteStorageForTasks } from "@/lib/trash";
import {
  authz,
  dbState,
  listRow,
  spaceRow,
  statusRow,
} from "@/test/authz-mock";

// u1 is OWNER of ws-1 with access to space-A. The "victim" rows built by the
// shared row builders live in ws-2 / space-V and must stay out of reach.
beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.mocked(refreshWorkspace).mockReset();
  vi.mocked(deleteStorageForTasks).mockReset();
  h.eq.mockClear();
  h.and.mockClear();
  h.inArray.mockClear();
  authz.memberships = { "ws-1": "OWNER" };
  authz.perms = { "ws-1/space-A": "full_access" };
  authz.spaces = { "space-A": "ws-1" };
});

describe("list actions: a list in another workspace is refused", () => {
  const cases: [string, () => Promise<unknown>, string][] = [
    [
      "updateList",
      () => updateList("ws-1", "space-A", "list-V", { name: "x" }),
      "List not found",
    ],
    [
      "archiveList",
      () => archiveList("ws-1", "space-A", "list-V"),
      "List not found",
    ],
    [
      "unarchiveList",
      () => unarchiveList("ws-1", "space-A", "list-V"),
      "List not found",
    ],
    [
      "duplicateList",
      () => duplicateList("ws-1", "space-A", "list-V", {}),
      "List not found",
    ],
    [
      "createListStatus",
      () =>
        createListStatus("ws-1", "space-A", "list-V", {
          name: "x",
          color: "#112233",
          type: "OPEN",
        }),
      "List not found",
    ],
    [
      "reorderListStatuses",
      () => reorderListStatuses("ws-1", "space-A", "list-V", ["s1"]),
      "List not found",
    ],
    [
      "getListTaskCounts",
      () => getListTaskCounts("ws-1", "space-A", "list-V"),
      "Unauthorized",
    ],
    [
      "getListStatuses",
      () => getListStatuses("ws-1", "space-A", "list-V"),
      "Unauthorized",
    ],
  ];

  it.each(cases)("%s", async (_name, call, notFound) => {
    dbState.selectQueue.push([listRow()]);
    const res = await call();
    expect(res).toEqual({ error: notFound });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("deleteList", () => {
  it("OWNER of ws-1 cannot delete a ws-2 list and no storage is touched", async () => {
    dbState.selectQueue.push([listRow()]);
    authz.memberships = { "ws-1": "OWNER" };

    const res = await deleteList("ws-1", "space-A", "list-V");

    expect(res).toEqual({
      error: "Only Admin and Owner can permanently delete lists",
    });
    expect(deleteStorageForTasks).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("missing list deletes nothing", async () => {
    const res = await deleteList("ws-1", "space-A", "list-V");

    expect(res).toEqual({ error: "List not found" });
    expect(deleteStorageForTasks).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("OWNER deletes a list in their own workspace: storage first, then the row", async () => {
    dbState.selectQueue.push(
      [listRow({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" })],
      [{ id: "t1" }, { id: "t2" }]
    );

    const res = await deleteList("ws-9", "space-A", "list-A");

    expect(res).toEqual({ ok: true });
    expect(deleteStorageForTasks).toHaveBeenCalledWith(["t1", "t2"]);
    expect(dbState.writes).toHaveLength(1);
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });
});

describe("status actions", () => {
  it("updateListStatus: foreign status is refused", async () => {
    dbState.selectQueue.push([statusRow()]);

    const res = await updateListStatus(
      "ws-1",
      "space-A",
      "list-A",
      "status-V",
      { name: "x" }
    );

    expect(res).toEqual({ error: "Status not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("deleteListStatus: foreign status is refused", async () => {
    dbState.selectQueue.push([statusRow()]);

    const res = await deleteListStatus("ws-1", "space-A", "list-A", "status-V");

    expect(res).toEqual({ error: "Status not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("createListStatus: full access on space-A does not open list-B", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "full_access" };
    dbState.selectQueue.push([
      listRow({ workspaceId: "ws-1", spaceId: "space-B", listId: "list-B" }),
    ]);

    const res = await createListStatus("ws-1", "space-A", "list-B", {
      name: "x",
      color: "#112233",
      type: "OPEN",
    });

    expect(res).toEqual({ error: "List not found" });
    expect(dbState.writes).toEqual([]);
  });
});

describe("createList", () => {
  it("OWNER of ws-1 cannot create a list in ws-2's space", async () => {
    dbState.selectQueue.push([spaceRow()]);

    const res = await createList("ws-1", "space-V", { name: "x" });

    expect(res).toEqual({ error: "Project not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("getFilteredTasks", () => {
  it("cannot read a ws-2 list from an own space", async () => {
    dbState.selectQueue.push([listRow()]);

    const res = await getFilteredTasks("ws-1", "space-A", "list-V", {});

    expect(res).toEqual({ error: "Forbidden" });
    expect(db.select).toHaveBeenCalledTimes(1);
  });
});

describe("own-workspace behaviour is kept", () => {
  it("unarchiveList: works on an archived list in the caller's workspace", async () => {
    dbState.selectQueue.push([
      listRow({
        workspaceId: "ws-1",
        spaceId: "space-A",
        listId: "list-A",
        isArchived: true,
      }),
    ]);

    const res = await unarchiveList("ws-1", "space-A", "list-A");

    expect(res).toEqual({ ok: true });
    expect(dbState.writes).toHaveLength(1);
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("updateList: refresh uses the list's workspace, not the caller's", async () => {
    dbState.selectQueue.push([
      listRow({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" }),
    ]);

    const res = await updateList("ws-9", "space-A", "list-A", { name: "x" });

    expect(res).toEqual({ ok: true });
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
    expect(refreshWorkspace).not.toHaveBeenCalledWith("ws-9");
  });
});

// The condition returned by the nth-recorded call of a recording builder.
const resultsOf = (fn: typeof h.eq) => fn.mock.results.map((r) => r.value);

// True when some `and(...)` call received `eq(column, value)` for every pair
// plus, when given, the condition returned by `inArray(column, ids)`.
function builtAnd(
  pairs: [unknown, unknown][],
  inArrayOf?: [unknown, unknown[]]
) {
  const eqIndex = (cond: unknown) => resultsOf(h.eq).indexOf(cond);
  const inArrayIndex = (cond: unknown) => resultsOf(h.inArray).indexOf(cond);
  return h.and.mock.calls.some((args: unknown[]) => {
    const pairsOk = pairs.every(([col, val]) =>
      args.some((a) => {
        const i = eqIndex(a);
        return (
          i !== -1 &&
          h.eq.mock.calls[i][0] === col &&
          h.eq.mock.calls[i][1] === val
        );
      })
    );
    if (!pairsOk) {
      return false;
    }
    if (!inArrayOf) {
      return true;
    }
    return args.some((a) => {
      const i = inArrayIndex(a);
      return (
        i !== -1 &&
        h.inArray.mock.calls[i][0] === inArrayOf[0] &&
        JSON.stringify(h.inArray.mock.calls[i][1]) ===
          JSON.stringify(inArrayOf[1])
      );
    });
  });
}

describe("reorderListStatuses", () => {
  const ownListRow = () =>
    listRow({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" });
  const status = (id: string, orderIndex: number) => ({
    id,
    name: id,
    color: "#112233",
    type: "OPEN",
    dashboardCategory: "OPEN",
    orderIndex,
  });

  it("the web action is a thin wrapper over the service and keeps its messages", async () => {
    // The list lock, then the list's two statuses.
    dbState.selectQueue.push(
      [ownListRow()],
      [{ id: "list-A" }],
      [status("status-A", 1000), status("status-B", 2000)]
    );

    const res = await reorderListStatuses("ws-1", "space-A", "list-A", [
      "status-B",
      "status-A",
    ]);

    expect(res).toEqual({ ok: true });
    expect(dbState.writes).toHaveLength(2);
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("every update is bound to the authorized list", async () => {
    dbState.selectQueue.push(
      [ownListRow()],
      [{ id: "list-A" }],
      [status("status-A", 1000), status("status-B", 2000)]
    );

    await reorderListStatuses("ws-1", "space-A", "list-A", [
      "status-B",
      "status-A",
    ]);

    for (const id of ["status-A", "status-B"]) {
      expect(
        builtAnd([
          [listStatus.id, id],
          [listStatus.listId, "list-A"],
        ])
      ).toBe(true);
    }
  });

  it("a foreign status id is refused and nothing is written", async () => {
    dbState.selectQueue.push(
      [ownListRow()],
      [{ id: "list-A", isArchived: false, spaceIsArchived: false }],
      [status("status-A", 1000)]
    );

    const res = await reorderListStatuses("ws-1", "space-A", "list-A", [
      "status-V",
      "status-A",
    ]);

    // The web caller gets its own text; the MCP tool keeps the service text.
    expect(res).toEqual({
      error:
        "The statuses changed in another tab. The list has been refreshed — try again.",
    });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("keeps the Full Access message", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue.push([ownListRow()]);

    const res = await reorderListStatuses("ws-1", "space-A", "list-A", [
      "status-A",
    ]);

    expect(res).toEqual({ error: "You need Full Access to reorder statuses" });
    expect(dbState.writes).toEqual([]);
  });
});

describe("createListStatus goes through createStatus, so it gets the type-group placement", () => {
  it("a new CLOSED status goes after the existing ones, a new OPEN one after the last OPEN", async () => {
    const row = (id: string, type: string, orderIndex: number) => ({
      id,
      name: id,
      color: "#112233",
      type,
      dashboardCategory: "OPEN",
      orderIndex,
    });
    const siblings = () => [
      row("s0", "OPEN", 1000),
      row("s1", "ACTIVE", 2000),
      row("s2", "CLOSED", 3000),
    ];
    const ownListRow = () =>
      listRow({ workspaceId: "ws-1", spaceId: "space-A", listId: "list-A" });

    dbState.selectQueue.push(
      [ownListRow()],
      [{ id: "list-A" }],
      [],
      siblings()
    );
    const open = await createListStatus("ws-1", "space-A", "list-A", {
      name: "Backlog",
      color: "#112233",
      type: "OPEN",
    });
    expect(open).toHaveProperty("statusId");
    const insert = dbState.writes[0].args[1] as { orderIndex: number };
    // Todo stays first; the new OPEN one is second, the rest shift down.
    expect(insert.orderIndex).toBe(2000);
    expect(
      dbState.writes
        .slice(1)
        .map(
          (w) =>
            (w.args[w.args.indexOf("set") + 1] as { orderIndex: number })
              .orderIndex
        )
    ).toEqual([3000, 4000]);
  });
});

describe("getWorkspaceLists", () => {
  it("only lists spaces the caller can access, so a private space stays hidden", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = { "ws-1/space-A": "view" };
    authz.spaces = { "space-A": "ws-1", "space-B": "ws-1" };
    dbState.selectQueue.push([]);

    const res = await getWorkspaceLists("ws-1", "list-A");

    expect(res).toEqual({ spaces: [] });
    expect(
      builtAnd(
        [
          [space.workspaceId, "ws-1"],
          [space.isArchived, false],
        ],
        [space.id, ["space-A"]]
      )
    ).toBe(true);
  });

  it("no accessible spaces gives an empty result without a list query", async () => {
    authz.memberships = { "ws-1": "MEMBER" };
    authz.perms = {};
    authz.spaces = {};

    const res = await getWorkspaceLists("ws-1", "list-A");

    expect(res).toEqual({ spaces: [] });
    expect(db.select).not.toHaveBeenCalled();
  });
});
