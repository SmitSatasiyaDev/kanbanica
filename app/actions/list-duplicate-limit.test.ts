import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  requireTaskCapacity: vi.fn(),
  selectQueue: [] as unknown[][],
  inserts: [] as { table: unknown; values: unknown }[],
  // Ids createId hands out first, in call order; it generates after that.
  createIds: [] as string[],
}));

vi.mock("@paralleldrive/cuid2", async (orig) => {
  const actual = await orig<typeof import("@paralleldrive/cuid2")>();
  return {
    ...actual,
    createId: () => h.createIds.shift() ?? actual.createId(),
  };
});
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn(async () => ({ user: { id: "u1" } })) } },
}));
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
// The real lookup, with its calls recorded.
vi.mock("@/lib/services/epic-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/epic-service")>();
  return { ...actual, loadEpicSummaries: vi.fn(actual.loadEpicSummaries) };
});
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
import { listStatus, task, taskExternalLink, taskLink } from "@/db/schema";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import { loadEpicSummaries } from "@/lib/services/epic-service";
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
  vi.mocked(loadEpicSummaries).mockClear();
  h.selectQueue.length = 0;
  h.inserts.length = 0;
  h.createIds.length = 0;
  tx.select.mockClear();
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

describe("duplicateList — card model", () => {
  const statusOf = (
    id: string,
    type: string,
    orderIndex: number,
    role: string | null
  ) => ({
    id,
    listId: "l1",
    name: id,
    color: "#112233",
    type,
    dashboardCategory: "OPEN",
    orderIndex,
    role,
  });
  // The options that leave only the dependency and task_link reads in the
  // transaction: links are copied under copyDependencies.
  const linksOnly = {
    name: "Copy",
    copyAssignees: false,
    copyTags: false,
    copyChecklists: false,
    copyDependencies: true,
  };
  // The reads after the tasks: the dependencies (none), then the links.
  const seedLinks = (tasks: unknown[], links: unknown[]) => {
    seed(tasks);
    h.selectQueue.push([], links);
  };
  const insertedOf = (table: unknown) =>
    h.inserts.find((i) => i.table === table)?.values as
      | Record<string, unknown>[]
      | undefined;

  it("duplicateList copies roles and task types", async () => {
    h.selectQueue.push(
      [ownList],
      [source],
      [
        statusOf("s-open", "OPEN", 1000, "todo"),
        statusOf("s-plain", "ACTIVE", 2000, null),
        statusOf("s-closed", "CLOSED", 3000, "cancelled"),
      ],
      [
        mkTask("a", { type: "bug" }),
        mkTask("b", { type: "epic" }),
        mkTask("c", { type: "task" }),
      ],
      [{ maxIdx: 0 }]
    );

    await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    const statuses = insertedOf(listStatus) ?? [];
    expect(statuses.map((s) => [s.name, s.role])).toEqual([
      ["s-open", "todo"],
      ["s-plain", null],
      ["s-closed", "cancelled"],
    ]);
    const tasks = insertedOf(task) ?? [];
    expect(Object.fromEntries(tasks.map((t) => [t.title, t.type]))).toEqual({
      a: "bug",
      b: "epic",
      c: "task",
    });
  });

  it("copies carry no externalRef", async () => {
    seed([
      mkTask("a", { externalRef: "KEY-1" }),
      mkTask("b", { parentTaskId: "a", externalRef: "KEY-2" }),
      mkTask("c"),
    ]);

    await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    const tasks = insertedOf(task) ?? [];
    expect(tasks).toHaveLength(3);
    expect(tasks.every((t) => t.externalRef === null)).toBe(true);
  });

  it("copies task_link rows between copied tasks only", async () => {
    seedLinks(
      [mkTask("a"), mkTask("b")],
      [
        { taskId: "a", targetTaskId: "b", kind: "relates_to" },
        { taskId: "b", targetTaskId: "a", kind: "duplicate_of" },
        // One end is not in the copied set: left out.
        { taskId: "a", targetTaskId: "outside", kind: "relates_to" },
        { taskId: "outside", targetTaskId: "b", kind: "duplicate_of" },
      ]
    );

    await duplicateList("ws-1", "sp-1", "l1", linksOnly);

    const newIds = Object.fromEntries(
      (insertedOf(task) ?? []).map((t) => [t.title, t.id])
    );
    const links = insertedOf(taskLink) ?? [];
    expect(links).toHaveLength(2);
    const related = links.find((l) => l.kind === "relates_to");
    const dup = links.find((l) => l.kind === "duplicate_of");
    expect(new Set([related?.taskId, related?.targetTaskId])).toEqual(
      new Set([newIds.a, newIds.b])
    );
    // The duplicate points the same way as in the source: b is the duplicate.
    expect(dup).toMatchObject({
      taskId: newIds.b,
      targetTaskId: newIds.a,
    });
    for (const l of links) {
      expect(l).toMatchObject({
        id: expect.any(String),
        workspaceId: "ws-1",
        createdBy: "u1",
      });
    }
  });

  it("a related pair is stored with the smaller new id first", async () => {
    // The copy of a gets the larger id, so the pair has to swap.
    h.createIds.push("list-new", "t-zzz", "t-aaa");
    seedLinks(
      [mkTask("a"), mkTask("b")],
      [{ taskId: "a", targetTaskId: "b", kind: "relates_to" }]
    );

    await duplicateList("ws-1", "sp-1", "l1", linksOnly);

    const [link] = insertedOf(taskLink) ?? [];
    expect(link).toMatchObject({
      kind: "relates_to",
      taskId: "t-aaa",
      targetTaskId: "t-zzz",
    });
  });

  it("an external link is not read or copied", async () => {
    seedLinks([mkTask("a"), mkTask("b")], []);

    await duplicateList("ws-1", "sp-1", "l1", linksOnly);

    expect(insertedOf(taskLink)).toBeUndefined();
    expect(insertedOf(taskExternalLink)).toBeUndefined();
    // Only the dependency and task_link reads ran in the transaction.
    expect(tx.select).toHaveBeenCalledTimes(2);
  });

  it("no link rows are written when there are none between copied tasks", async () => {
    seedLinks(
      [mkTask("a"), mkTask("b")],
      [{ taskId: "a", targetTaskId: "outside", kind: "relates_to" }]
    );

    await duplicateList("ws-1", "sp-1", "l1", linksOnly);

    expect(insertedOf(taskLink)).toBeUndefined();
  });

  it("no link is read or written when copyDependencies is false", async () => {
    seedLinks(
      [mkTask("a"), mkTask("b")],
      [{ taskId: "a", targetTaskId: "b", kind: "relates_to" }]
    );

    const res = await duplicateList("ws-1", "sp-1", "l1", {
      ...linksOnly,
      copyDependencies: false,
    });

    expect(res).toHaveProperty("listId");
    expect(tx.select).not.toHaveBeenCalled();
    expect(insertedOf(taskLink)).toBeUndefined();
    expect(insertedOf(task)).toHaveLength(2);
  });
});

describe("duplicateList — epics", () => {
  const copies = () =>
    Object.fromEntries(
      (
        (h.inserts.find((i) => i.table === task)?.values ?? []) as Record<
          string,
          unknown
        >[]
      ).map((t) => [t.title, t])
    );

  it("duplicateList remaps epic_id to the copied epic", async () => {
    seed([
      mkTask("epic", { type: "epic" }),
      mkTask("member", { epicId: "epic" }),
      mkTask("loose"),
    ]);

    await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    const rows = copies();
    expect(rows.member.epicId).toBe(rows.epic.id);
    expect(rows.epic.epicId).toBeNull();
    expect(rows.loose.epicId).toBeNull();
    // The epic came along, so no epic lookup ran.
    expect(h.selectQueue).toHaveLength(0);
  });

  it("an epic outside the copy is kept only when the copier can open it", async () => {
    h.selectQueue.push(
      [ownList],
      [source],
      [],
      [
        mkTask("a", { epicId: "e-open" }),
        mkTask("b", { epicId: "e-open" }),
        mkTask("c", { epicId: "e-hidden" }),
      ],
      // One lookup for every epic outside the copy; e-hidden is in a project
      // the copier cannot open, so it does not come back.
      [{ id: "e-open", seqNumber: 12, title: "Checkout" }],
      [{ maxIdx: 0 }]
    );

    await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    const rows = copies();
    expect(rows.a.epicId).toBe("e-open");
    expect(rows.b.epicId).toBe("e-open");
    expect(rows.c.epicId).toBeNull();
  });

  it("a copied epic that is archived is not joined by its copied members", async () => {
    seed([
      mkTask("epic", { type: "epic", isArchived: true }),
      mkTask("member", { epicId: "epic" }),
    ]);

    await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    expect(copies().member.epicId).toBeNull();
  });

  it("the outside lookup leaves archived epics out", async () => {
    h.selectQueue.push(
      [ownList],
      [source],
      [],
      [mkTask("a", { epicId: "e-open" })],
      [],
      [{ maxIdx: 0 }]
    );

    await duplicateList("ws-1", "sp-1", "l1", { name: "Copy" });

    expect(loadEpicSummaries).toHaveBeenCalledWith(
      ["e-open"],
      expect.any(Array),
      { joinableOnly: true }
    );
  });
});
