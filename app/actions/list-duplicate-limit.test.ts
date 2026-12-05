import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  requireTaskCapacity: vi.fn(),
  selectQueue: [] as unknown[][],
  inserts: [] as { table: unknown; values: unknown }[],
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn(async () => ({ user: { id: "u1" } })) } },
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/workspace-limits", () => ({
  requireTaskCapacity: h.requireTaskCapacity,
}));

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "where", "orderBy", "innerJoin", "leftJoin"]) {
    chain[m] = () => chain;
  }
  chain.limit = () => Promise.resolve(rows);
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

const tx = {
  select: vi.fn(selectChain),
  insert: vi.fn((table: unknown) => ({
    values: (values: unknown) => {
      h.inserts.push({ table, values });
      return Promise.resolve();
    },
  })),
};

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  },
}));

import { duplicateList } from "@/app/actions/list";
import { listStatus, task } from "@/db/schema";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import { authz, listRow } from "@/test/authz-mock";

// authorizeList reads the list's own location first.
const ownList = listRow({
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: "l1",
});

const source = {
  id: "l1",
  spaceId: "sp-1",
  name: "Backlog",
  color: null,
  description: null,
};
const mkTask = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  parentTaskId: null,
  statusId: null,
  title: id,
  description: null,
  priority: "NONE",
  reporterId: "u1",
  reporterAgentId: null,
  dueDateStart: null,
  dueDateEnd: null,
  orderIndex: 1000,
  isArchived: false,
  archivedAt: null,
  ...over,
});

// select order in duplicateList: list context, source, statuses, tasks,
// max(order index)
function seed(tasks: unknown[]) {
  h.selectQueue.push([ownList], [source], [], tasks, [{ maxIdx: 0 }]);
}

beforeEach(() => {
  authz.reset();
  authz.memberships = { "ws-1": "OWNER" };
  authz.perms = { "ws-1/sp-1": "full_access" };
  authz.spaces = { "sp-1": "ws-1" };
  vi.mocked(refreshWorkspace).mockClear();
  h.selectQueue.length = 0;
  h.inserts.length = 0;
  h.requireTaskCapacity.mockReset().mockResolvedValue({ seqBase: 10 });
});

describe("duplicateList — task limit", () => {
  it("reserves capacity for every task it will create (incl. subtasks and archived when copied)", async () => {
    seed([
      mkTask("a"),
      mkTask("b", { isArchived: true }),
      mkTask("c", { parentTaskId: "a" }),
    ]);

    const res = await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    expect(res).toHaveProperty("listId");
    expect(h.requireTaskCapacity).toHaveBeenCalledWith(tx, "ws-1", 3);
  });

  it("gates capacity on the list's own workspace, not the caller's workspace id", async () => {
    seed([mkTask("a"), mkTask("b"), mkTask("c")]);

    await duplicateList("ws-9", "sp-9", "l1", { name: "Copy" });

    expect(h.requireTaskCapacity).toHaveBeenCalledWith(tx, "ws-1", 3);
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
    for (const ins of h.inserts) {
      const rows = ([] as Record<string, unknown>[]).concat(
        ins.values as Record<string, unknown>[]
      );
      for (const r of rows) {
        expect(r.workspaceId ?? "ws-1").toBe("ws-1");
        expect(r.spaceId ?? "sp-1").toBe("sp-1");
      }
    }
  });

  it("is rejected whole when the tasks don't fit — no list, status or task rows are inserted", async () => {
    seed([mkTask("a"), mkTask("b")]);
    h.requireTaskCapacity.mockResolvedValue({
      error: "Workspace task limit reached (10).",
      code: "TASK_LIMIT_REACHED",
    });

    const res = await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    expect(res).toMatchObject({ code: "TASK_LIMIT_REACHED" });
    expect(h.inserts).toHaveLength(0);
  });

  it("an empty list needs no capacity and skips the gate", async () => {
    seed([]);

    const res = await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    expect(res).toHaveProperty("listId");
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("copyTasks=false creates no tasks, so nothing to reserve", async () => {
    h.selectQueue.push([ownList], [source], [], [{ maxIdx: 0 }]);

    const res = await duplicateList("ws-1", "sp-1", "l1", {
      name: "Copy",
      copyTasks: false,
    });

    expect(res).toHaveProperty("listId");
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });

  it("copies each status with its dashboard category", async () => {
    h.selectQueue.push(
      [ownList],
      [source],
      [
        {
          id: "st-1",
          name: "Backlog",
          color: "#111111",
          type: "OPEN",
          dashboardCategory: "OPEN",
          orderIndex: 1000,
        },
        {
          id: "st-2",
          name: "QA",
          color: "#222222",
          type: "ACTIVE",
          dashboardCategory: "REVIEW",
          orderIndex: 2000,
        },
        {
          id: "st-3",
          name: "Shipped",
          color: "#333333",
          type: "CLOSED",
          dashboardCategory: "COMPLETED",
          orderIndex: 3000,
        },
      ],
      [],
      [{ maxIdx: 0 }]
    );

    await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    const statusInsert = h.inserts.find((i) => i.table === listStatus);
    const rows = statusInsert?.values as Record<string, unknown>[];
    expect(
      rows.map(({ name, type, dashboardCategory, orderIndex }) => ({
        name,
        type,
        dashboardCategory,
        orderIndex,
      }))
    ).toEqual([
      {
        name: "Backlog",
        type: "OPEN",
        dashboardCategory: "OPEN",
        orderIndex: 1000,
      },
      {
        name: "QA",
        type: "ACTIVE",
        dashboardCategory: "REVIEW",
        orderIndex: 2000,
      },
      {
        name: "Shipped",
        type: "CLOSED",
        dashboardCategory: "COMPLETED",
        orderIndex: 3000,
      },
    ]);
  });

  it("duplicateList copies reporterAgentId", async () => {
    seed([
      mkTask("a", { reporterAgentId: "ag-1" }),
      mkTask("b", { parentTaskId: "a", reporterAgentId: "ag-2" }),
      mkTask("c"),
    ]);

    await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    const taskInsert = h.inserts.find((i) => i.table === task);
    const rows = taskInsert?.values as Record<string, unknown>[];
    expect(
      Object.fromEntries(rows.map((r) => [r.title, r.reporterAgentId]))
    ).toEqual({ a: "ag-1", b: "ag-2", c: null });
  });

  it("duplicateList keeps the source's status order and indexes", async () => {
    const status = (id: string, type: string, orderIndex: number) => ({
      id,
      listId: "l1",
      name: id,
      color: "#112233",
      type,
      dashboardCategory: "OPEN",
      orderIndex,
    });
    h.selectQueue.push(
      [ownList],
      [source],
      [
        status("s-open", "OPEN", 1000),
        status("s-active", "ACTIVE", 2000),
        status("s-closed", "CLOSED", 3000),
      ],
      [],
      [{ maxIdx: 0 }]
    );

    await duplicateList("ws-1", "sp-1", "l1", {
      name: "Copy",
      copyTasks: false,
    });

    const statusInsert = h.inserts.find((i) => i.table === listStatus);
    const rows = statusInsert?.values as Record<string, unknown>[];
    expect(rows.map((r) => [r.name, r.type, r.orderIndex])).toEqual([
      ["s-open", "OPEN", 1000],
      ["s-active", "ACTIVE", 2000],
      ["s-closed", "CLOSED", 3000],
    ]);
  });

  it("a list from another workspace is rejected before any gate", async () => {
    h.selectQueue.push([listRow()]);

    expect(await duplicateList("ws-1", "sp-1", "l1")).toEqual({
      error: "List not found",
    });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
  });
});
