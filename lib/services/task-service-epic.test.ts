import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  updateSets: [] as unknown[],
  inserts: [] as unknown[],
  order: [] as string[],
  requireEditAccess: vi.fn(),
  resolveTaskContext: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({
  writeActivityLog: (...args: unknown[]) => {
    h.order.push("log");
    return h.writeActivityLog(...args);
  },
}));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/permissions", () => ({
  hasPermissionLevel: vi.fn(() => true),
  getSpacePermission: vi.fn(async () => "edit"),
  requireViewAccess: vi.fn(async () => null),
  requireEditAccess: h.requireEditAccess,
  canAccessSpace: vi.fn(async () => true),
  getWorkspaceMembership: vi.fn(async () => ({
    role: "MEMBER",
    status: "ACTIVE",
  })),
  getAccessibleSpaceIds: vi.fn(async () => []),
}));
vi.mock("@/lib/services/task-context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-context")>();
  return { ...actual, resolveTaskContext: h.resolveTaskContext };
});

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "leftJoin", "innerJoin", "where", "orderBy"]) {
    chain[m] = () => chain;
  }
  chain.limit = () => Promise.resolve(rows);
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

function writeChain(record: unknown[], kind: string) {
  const chain: Record<string, unknown> = {};
  for (const m of ["where", "onConflictDoNothing", "onConflictDoUpdate"]) {
    chain[m] = () => chain;
  }
  chain.set = (v: unknown) => {
    h.updateSets.push(v);
    h.order.push(kind);
    return chain;
  };
  chain.values = (v: unknown) => {
    record.push(v);
    return chain;
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve([]).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    update: vi.fn(() => writeChain([], "update")),
    insert: vi.fn(() => writeChain(h.inserts, "insert")),
    delete: vi.fn(() => writeChain([], "delete")),
  },
}));

import { db } from "@/lib/db";
import {
  EPIC_HAS_TASKS_ERROR,
  EPIC_IN_EPIC_ERROR,
  EPIC_NOT_FOUND_ERROR,
} from "@/lib/services/epic-service";
import { loadTaskDetail, updateTask } from "@/lib/services/task-service";

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "Dana",
  email: "dana@x.io",
  source: "mcp",
  tokenId: "tok",
  scope: "write",
  workspaceId: null,
  ...over,
});
const web = () => actor({ source: "web", tokenId: undefined });

const ctx = {
  taskId: "t1",
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: "l1",
  statusId: "s1",
  title: "Task",
  externalRef: null,
};

const existing = (over: Record<string, unknown> = {}) => [
  {
    title: "Old",
    priority: "NONE",
    description: null,
    dueDateEnd: null,
    type: "task",
    externalRef: null,
    parentTaskId: null,
    listId: "l1",
    epicId: null,
    ...over,
  },
];
const epicRow = (over: Record<string, unknown> = {}) => [
  {
    id: "e1",
    seqNumber: 12,
    title: "Checkout",
    type: "epic",
    parentTaskId: null,
    isArchived: false,
    ...over,
  },
];
const doc = { type: "doc", content: [] };

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.updateSets.length = 0;
  h.inserts.length = 0;
  h.order.length = 0;
  h.requireEditAccess.mockResolvedValue(null);
  h.resolveTaskContext.mockResolvedValue(ctx);
});

describe("updateTask and epics", () => {
  it("updateTask with epicId null removes membership", async () => {
    h.selectQueue.push(existing({ epicId: "e1" }), epicRow());
    const res = await updateTask(actor(), "t1", { epicId: null });
    expect(res).toEqual({ ok: true });
    expect(h.updateSets).toHaveLength(1);
    expect(h.updateSets[0]).toMatchObject({ epicId: null });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "epic_changed",
      {
        from: "e1",
        to: null,
        from_title: "Checkout",
        from_number: 12,
        to_title: null,
        to_number: null,
        source: "mcp",
      }
    );
    // The card once, the epic once.
    expect(
      h.refreshWorkspace.mock.calls.map((c) => c[2]?.taskId).sort()
    ).toEqual(["e1", "t1"]);
  });

  it("a bad epicId writes nothing", async () => {
    // The first lookup is the card's own location, the second the epic's.
    h.resolveTaskContext.mockResolvedValueOnce(ctx).mockResolvedValueOnce(null);
    h.selectQueue.push(existing({ description: doc }));
    const res = await updateTask(actor(), "t1", {
      title: "New title",
      description: doc,
      epicId: "missing",
    });
    expect(res).toEqual({ error: EPIC_NOT_FOUND_ERROR });
    expect(h.updateSets).toHaveLength(0);
    expect(h.inserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("the membership is written after every other write", async () => {
    h.selectQueue.push(existing(), epicRow());
    h.resolveTaskContext.mockResolvedValue(ctx);
    const res = await updateTask(actor(), "t1", {
      title: "New title",
      epicId: "e1",
    });
    expect(res).toEqual({ ok: true });
    expect(h.updateSets).toHaveLength(2);
    expect(h.updateSets[0]).toMatchObject({ title: "New title" });
    expect(h.updateSets[1]).toMatchObject({ epicId: "e1" });
    // The title log comes before the epic log.
    expect(h.writeActivityLog.mock.calls.map((c) => c[2])).toEqual([
      "title_changed",
      "epic_changed",
    ]);
  });

  it("a card that already has an epic can't become one", async () => {
    // The pointer is read once: it names a live epic.
    h.selectQueue.push(existing({ epicId: "e1" }), [{ type: "epic" }]);
    const res = await updateTask(actor(), "t1", { type: "epic" });
    expect(res).toEqual({ error: EPIC_IN_EPIC_ERROR });
    expect(h.updateSets).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a pointer to a trashed task is cleared when the card becomes an epic", async () => {
    // The pointer's target is gone from the live rows.
    h.selectQueue.push(existing({ epicId: "e1" }), []);
    const res = await updateTask(actor(), "t1", { type: "epic" });
    expect(res).toEqual({ ok: true });
    expect(h.updateSets).toHaveLength(1);
    expect(h.updateSets[0]).toMatchObject({ type: "epic", epicId: null });
  });

  it("a pointer to a task that is no longer an epic is cleared too", async () => {
    h.selectQueue.push(existing({ epicId: "e1" }), [{ type: "task" }]);
    const res = await updateTask(actor(), "t1", { type: "epic" });
    expect(res).toEqual({ ok: true });
    expect(h.updateSets[0]).toMatchObject({ type: "epic", epicId: null });
  });

  it("a card with no pointer makes no pointer lookup", async () => {
    h.selectQueue.push(existing());
    await updateTask(actor(), "t1", { type: "epic" });
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("a card can leave its epic and become one in the same update", async () => {
    h.selectQueue.push(existing({ epicId: "e1" }), epicRow());
    const res = await updateTask(actor(), "t1", {
      type: "epic",
      epicId: null,
    });
    expect(res).toEqual({ ok: true });
    expect(h.updateSets[0]).toMatchObject({ type: "epic" });
    expect(h.updateSets[1]).toMatchObject({ epicId: null });
  });

  it("an epic can't join an epic in the same update that makes it one", async () => {
    h.selectQueue.push(existing());
    const res = await updateTask(actor(), "t1", {
      type: "epic",
      epicId: "e1",
    });
    expect(res).toEqual({ error: EPIC_IN_EPIC_ERROR });
    expect(h.updateSets).toHaveLength(0);
  });

  it("an epic with live members can't change type, and nothing is written", async () => {
    h.selectQueue.push(existing({ type: "epic" }), [{ id: "m1" }]);
    const res = await updateTask(actor(), "t1", {
      title: "New",
      description: doc,
      type: "task",
    });
    expect(res).toEqual({ error: EPIC_HAS_TASKS_ERROR });
    expect(h.updateSets).toHaveLength(0);
    expect(h.inserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("an epic with only trashed members changes type and lets them go", async () => {
    h.selectQueue.push(existing({ type: "epic" }), []);
    const res = await updateTask(actor(), "t1", { type: "task" });
    expect(res).toEqual({ ok: true });
    expect(h.updateSets).toEqual([
      expect.objectContaining({ type: "task" }),
      { epicId: null },
    ]);
  });

  it("no epicId and no type change from an epic means no new select for web actors", async () => {
    h.selectQueue.push(existing());
    await updateTask(web(), "t1", { title: "New", type: "bug" });
    expect(db.select).toHaveBeenCalledTimes(1);
  });
});

describe("loadTaskDetail and epics", () => {
  // The task row, the nine detail queries of a listless task, the agent
  // assignees, then the link and external link rows.
  const detail = (task: Record<string, unknown>, ...tail: unknown[][]) => [
    [
      {
        id: "t1",
        listId: null,
        parentTaskId: null,
        title: "Task",
        type: "task",
        epicId: null,
        ...task,
      },
    ],
    ...Array.from({ length: 9 }, () => [] as unknown[]),
    [],
    [],
    [],
    ...tail,
  ];
  const BASE_SELECTS = 13;

  beforeEach(() => {
    h.resolveTaskContext.mockResolvedValue({
      ...ctx,
      listId: null,
      statusId: null,
    });
  });

  it("no epicId means no new select for web actors", async () => {
    h.selectQueue.push(...detail({}));
    const res = await loadTaskDetail(web(), "t1");
    expect(res).toMatchObject({
      ok: true,
      epic: null,
      epicProgress: null,
      epicMembers: [],
      epicTotalMembers: 0,
    });
    expect(db.select).toHaveBeenCalledTimes(BASE_SELECTS);
  });

  it("loadTaskDetail adds the epic select only when epic_id is set", async () => {
    h.selectQueue.push(...detail({ epicId: "e1" }, epicRow()));
    const res = await loadTaskDetail(web(), "t1");
    expect(res).toMatchObject({
      ok: true,
      epic: { id: "e1", seqNumber: 12, title: "Checkout" },
      epicProgress: null,
    });
    // One select more than without an epic, and it ran last.
    expect(db.select).toHaveBeenCalledTimes(BASE_SELECTS + 1);
  });

  it("a trashed epic reads as no epic", async () => {
    h.selectQueue.push(...detail({ epicId: "e1" }, []));
    const res = await loadTaskDetail(web(), "t1");
    expect(res).toMatchObject({ ok: true, epic: null });
  });

  it("an epic's detail adds progress and members, and nothing else", async () => {
    h.selectQueue.push(
      ...detail(
        { type: "epic" },
        [{ visible: 2, closed: 1, everyone: 3 }],
        [
          {
            id: "m1",
            seqNumber: 3,
            title: "One",
            statusName: "Done",
            statusColor: "#0a0",
            statusType: "CLOSED",
            projectId: "sp-1",
            projectName: "Alpha",
          },
        ]
      )
    );
    const res = await loadTaskDetail(web(), "t1");
    expect(res).toMatchObject({
      ok: true,
      epic: null,
      epicProgress: { total: 2, closed: 1, hiddenCount: 1 },
      epicTotalMembers: 2,
      epicMembers: [
        {
          id: "m1",
          seqNumber: 3,
          title: "One",
          status: { name: "Done", color: "#0a0", type: "CLOSED" },
          projectId: "sp-1",
          projectName: "Alpha",
        },
      ],
    });
    expect(db.select).toHaveBeenCalledTimes(BASE_SELECTS + 2);
  });
});
