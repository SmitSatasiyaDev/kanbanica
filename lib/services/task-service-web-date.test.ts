import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

// createTask and createSubtask run the REAL custom field hook here (the create
// modal sends a DATE as an ISO instant, the MCP tools as YYYY-MM-DD). Epic and
// card template hooks are stubbed; the db is a select queue.
const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  txInserts: [] as { table: unknown; values: unknown }[],
  requireTaskCapacity: vi.fn(),
  resolveTaskContext: vi.fn(),
  applyCardTemplate: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({ writeActivityLog: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/workspace-limits", () => ({
  requireTaskCapacity: h.requireTaskCapacity,
}));
vi.mock("@/lib/space-recipients", () => ({
  spaceRecipientUserIds: vi.fn(async () => []),
}));
vi.mock("@/lib/permissions", () => ({
  hasPermissionLevel: vi.fn(),
  getSpacePermission: vi.fn(),
  requireViewAccess: vi.fn(),
  requireEditAccess: vi.fn(async () => null),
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
vi.mock("@/lib/services/epic-service", () => ({
  checkEpicForCreate: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/services/card-template-service", () => ({
  applyCardTemplate: h.applyCardTemplate,
}));

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "leftJoin", "innerJoin", "orderBy", "where"]) {
    chain[m] = () => chain;
  }
  chain.limit = () => Promise.resolve(rows);
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

function writeChain(table?: unknown) {
  const chain: Record<string, unknown> = {};
  for (const m of ["where", "onConflictDoNothing", "returning", "set"]) {
    chain[m] = () => chain;
  }
  chain.values = (v: unknown) => {
    h.txInserts.push({ table, values: v });
    return chain;
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve([]).then(resolve);
  return chain;
}

const tx = {
  insert: vi.fn((table: unknown) => writeChain(table)),
  select: vi.fn(selectChain),
};

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    insert: vi.fn((table: unknown) => writeChain(table)),
    update: vi.fn(() => writeChain()),
    delete: vi.fn(() => writeChain()),
    transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  },
}));

import { customFieldValue } from "@/db/schema";
import { createSubtask, createTask } from "@/lib/services/task-service";

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "Dana",
  email: "dana@x.io",
  source: "web",
  scope: "write",
  workspaceId: null,
  ...over,
});

const dateField = {
  id: "f-date",
  workspaceId: "ws-1",
  spaceId: null,
  listId: null,
  name: "Due by",
  slug: "due-by",
  description: null,
  placeholder: null,
  type: "DATE",
  config: {},
  defaultValue: null,
  required: true,
  isArchived: false,
  archivedAt: null,
  orderIndex: 1000,
};

const ISO_INSTANT = "2026-12-31T00:00:00.000Z";

const base = {
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: "l1",
  title: "New task",
  customFields: [{ field: "f-date", value: ISO_INSTANT }],
};

const valuesInserted = () =>
  h.txInserts
    .filter((entry) => entry.table === customFieldValue)
    .flatMap((entry) => entry.values as { fieldId: string; value: unknown }[]);

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.txInserts.length = 0;
  h.requireTaskCapacity.mockResolvedValue({ seqBase: 41 });
  h.resolveTaskContext.mockResolvedValue({
    taskId: "p1",
    workspaceId: "ws-1",
    spaceId: "sp-1",
    listId: "l1",
    statusId: "s1",
    title: "Parent",
  });
  h.applyCardTemplate.mockImplementation(
    async (input: { description: unknown }) => ({
      ok: true,
      description: input.description,
    })
  );
});

describe("a required DATE field at create from the web", () => {
  it("createTask accepts an ISO instant from a web actor and stores it", async () => {
    h.selectQueue.push([{ id: "l1" }], [{ id: "s-todo" }], [dateField]);

    const res = await createTask(actor(), base);

    expect(res).toEqual({ taskId: expect.any(String), created: true });
    expect(valuesInserted()).toEqual([
      {
        id: expect.any(String),
        taskId: expect.any(String),
        fieldId: "f-date",
        value: ISO_INSTANT,
      },
    ]);
  });

  it("createTask still holds an MCP actor to YYYY-MM-DD", async () => {
    h.selectQueue.push([{ id: "l1" }], [{ id: "s-todo" }], [dateField]);

    const res = await createTask(actor({ source: "mcp", tokenId: "t" }), base);

    expect(res).toMatchObject({
      error: "DATE values are written as YYYY-MM-DD.",
    });
    expect(h.txInserts).toHaveLength(0);
  });

  it("createSubtask accepts an ISO instant from a web actor and stores it", async () => {
    h.selectQueue.push(
      [
        {
          id: "p1",
          listId: "l1",
          spaceId: "sp-1",
          workspaceId: "ws-1",
          parentTaskId: null,
        },
      ],
      [{ id: "s-todo" }],
      [dateField]
    );

    const res = await createSubtask(actor(), {
      parentTaskId: "p1",
      title: "Sub",
      customFields: base.customFields,
    });

    expect(res).toEqual({ taskId: expect.any(String), created: true });
    expect(valuesInserted()).toEqual([
      {
        id: expect.any(String),
        taskId: expect.any(String),
        fieldId: "f-date",
        value: ISO_INSTANT,
      },
    ]);
  });
});
