import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

// The three create hooks are mocked on purpose: this file pins WHERE
// createTask and createSubtask call them and what they do with the answers.
// The hook bodies have their own tests in the tasks that implement them.
const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  txInserts: [] as { table: unknown; values: unknown }[],
  order: [] as string[],
  requireTaskCapacity: vi.fn(),
  resolveTaskContext: vi.fn(),
  checkEpicForCreate: vi.fn(),
  prepareCustomFieldValues: vi.fn(),
  insertCustomFieldValues: vi.fn(),
  applyCardTemplate: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
  spaceRecipients: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/workspace-limits", () => ({
  requireTaskCapacity: h.requireTaskCapacity,
}));
vi.mock("@/lib/space-recipients", () => ({
  spaceRecipientUserIds: h.spaceRecipients,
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
  checkEpicForCreate: h.checkEpicForCreate,
}));
vi.mock("@/lib/services/custom-field-service", () => ({
  prepareCustomFieldValues: h.prepareCustomFieldValues,
  insertCustomFieldValues: h.insertCustomFieldValues,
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
    h.order.push("insert");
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
    insert: vi.fn(() => writeChain()),
    update: vi.fn(() => writeChain()),
    delete: vi.fn(() => writeChain()),
    transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  },
}));

import { db } from "@/lib/db";
import { createSubtask, createTask } from "@/lib/services/task-service";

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

const base = {
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: "l1",
  title: "New task",
};

// List check, landing status; then (with a ref) the lookup outside the
// transaction. A tag check would come next.
const arrange = (...rest: unknown[][]) =>
  h.selectQueue.push([{ id: "l1" }], [{ id: "s-todo" }], ...rest);

const FIELD_VALUES = [{ fieldId: "f1", value: "x" }];

const lastCallOrder = (fn: { mock: { invocationCallOrder: number[] } }) =>
  fn.mock.invocationCallOrder[0];

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.txInserts.length = 0;
  h.order.length = 0;
  h.requireTaskCapacity.mockImplementation(async () => {
    h.order.push("capacity");
    return { seqBase: 41 };
  });
  h.resolveTaskContext.mockResolvedValue({
    taskId: "p1",
    workspaceId: "ws-1",
    spaceId: "sp-1",
    listId: "l1",
    statusId: "s1",
    title: "Parent",
  });
  h.spaceRecipients.mockResolvedValue([]);
  h.checkEpicForCreate.mockImplementation(async () => ({ ok: true }));
  h.prepareCustomFieldValues.mockImplementation(async () => ({
    ok: true,
    values: [],
  }));
  h.applyCardTemplate.mockImplementation(
    async (input: { description: unknown }) => ({
      ok: true,
      description: input.description,
    })
  );
  h.insertCustomFieldValues.mockImplementation(async () => {
    h.order.push("fields");
  });
});

describe("createTask hooks", () => {
  it("createTask calls epic, custom field and template hooks in that order after the ref lookup", async () => {
    // Ref lookup (outside the transaction), then the tag check.
    arrange([], [{ id: "tag1" }]);
    const res = await createTask(actor(), {
      ...base,
      externalRef: "R-1",
      tagIds: ["tag1"],
      epicId: "e1",
      type: "bug",
      priority: "HIGH",
      dueDateEnd: "2026-12-31",
      customFields: [{ field: "sev", value: "high" }],
    });
    expect(res).toEqual({ taskId: expect.any(String), created: true });

    // The 3rd and 4th selects on the plain client are the ref lookup and the
    // tag check; every hook runs after both.
    const selects = vi.mocked(db.select).mock.invocationCallOrder;
    expect(selects).toHaveLength(4);
    const epic = lastCallOrder(h.checkEpicForCreate);
    const fields = lastCallOrder(h.prepareCustomFieldValues);
    const template = lastCallOrder(h.applyCardTemplate);
    expect(epic).toBeGreaterThan(selects[3]);
    expect(fields).toBeGreaterThan(epic);
    expect(template).toBeGreaterThan(fields);
    // All of them run before the transaction opens.
    expect(template).toBeLessThan(lastCallOrder(vi.mocked(db.transaction)));

    expect(h.checkEpicForCreate).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: "ws-1",
      epicId: "e1",
      isSubtask: false,
      type: "bug",
    });
    expect(h.prepareCustomFieldValues).toHaveBeenCalledWith(
      expect.anything(),
      { workspaceId: "ws-1", spaceId: "sp-1", listId: "l1" },
      [{ field: "sev", value: "high" }]
    );
    expect(h.applyCardTemplate).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      spaceId: "sp-1",
      type: "bug",
      description: undefined,
      priority: "HIGH",
      dueDateEnd: "2026-12-31",
      assigneeIds: [],
      tagIds: ["tag1"],
      fieldValues: [],
    });
  });

  it("passes the validated field values from the custom field hook to the template hook", async () => {
    arrange();
    h.prepareCustomFieldValues.mockResolvedValue({
      ok: true,
      values: FIELD_VALUES,
    });
    await createTask(actor(), base);
    expect(h.applyCardTemplate.mock.calls[0][0].fieldValues).toEqual(
      FIELD_VALUES
    );
  });

  it("defaults the template input: type task, priority NONE, no due date, empty custom fields", async () => {
    arrange();
    await createTask(actor(), base);
    expect(h.applyCardTemplate.mock.calls[0][0]).toMatchObject({
      type: "task",
      priority: "NONE",
      dueDateEnd: null,
    });
    expect(h.prepareCustomFieldValues.mock.calls[0][2]).toEqual([]);
  });

  it.each([
    ["epic", () => h.checkEpicForCreate, { error: "Epic not found" }],
    [
      "custom field",
      () => h.prepareCustomFieldValues,
      { error: "Field not found", code: "FIELD_NOT_FOUND" },
    ],
    [
      "template",
      () => h.applyCardTemplate,
      {
        error: "This card type's template needs more: see missing.",
        code: "TEMPLATE_REQUIREMENTS",
        missing: [{ kind: "field", name: "priority" }],
      },
    ],
  ])(
    "a hook error is returned and nothing is inserted (%s)",
    async (_name, hook, answer) => {
      arrange();
      hook().mockResolvedValue(answer);
      const res = await createTask(actor(), base);
      expect(res).toEqual(answer);
      expect(h.requireTaskCapacity).not.toHaveBeenCalled();
      expect(db.transaction).not.toHaveBeenCalled();
      expect(h.txInserts).toHaveLength(0);
      expect(h.insertCustomFieldValues).not.toHaveBeenCalled();
      expect(h.writeActivityLog).not.toHaveBeenCalled();
      expect(h.createNotifications).not.toHaveBeenCalled();
    }
  );

  it("a hook error stops the later hooks", async () => {
    arrange();
    h.checkEpicForCreate.mockResolvedValue({ error: "Epic not found" });
    await createTask(actor(), base);
    expect(h.prepareCustomFieldValues).not.toHaveBeenCalled();
    expect(h.applyCardTemplate).not.toHaveBeenCalled();
  });

  it("the template description replaces the given one", async () => {
    arrange();
    const given = { type: "doc", content: [] };
    const templated = {
      type: "doc",
      content: [{ type: "heading", content: [] }],
    };
    h.applyCardTemplate.mockResolvedValue({ ok: true, description: templated });
    await createTask(actor(), { ...base, description: given });
    expect(h.txInserts[0].values).toMatchObject({ description: templated });
  });

  it("custom field values are inserted inside the transaction after requireTaskCapacity", async () => {
    arrange([{ id: "tag1" }]);
    h.prepareCustomFieldValues.mockResolvedValue({
      ok: true,
      values: FIELD_VALUES,
    });
    const res = await createTask(actor(), { ...base, tagIds: ["tag1"] });
    const { taskId } = res as { taskId: string };
    expect(h.insertCustomFieldValues).toHaveBeenCalledExactlyOnceWith(
      tx,
      taskId,
      FIELD_VALUES
    );
    // capacity, task row, watcher, tag, then the field values.
    expect(h.order).toEqual([
      "capacity",
      "insert",
      "insert",
      "insert",
      "fields",
    ]);
  });

  it("no epicId leaves the insert payload unchanged", async () => {
    arrange();
    await createTask(actor(), base);
    expect(h.txInserts[0].values).not.toHaveProperty("epicId");
    h.txInserts.length = 0;

    arrange();
    await createTask(actor(), { ...base, epicId: null });
    expect(h.txInserts[0].values).not.toHaveProperty("epicId");
    h.txInserts.length = 0;

    arrange();
    await createTask(actor(), { ...base, epicId: "e1" });
    expect(h.txInserts[0].values).toMatchObject({ epicId: "e1" });
  });

  it("a repeated ref returns before any hook runs", async () => {
    arrange([{ id: "t-old", isArchived: false, parentTaskId: null }]);
    const res = await createTask(actor(), {
      ...base,
      externalRef: "R-1",
      epicId: "e1",
    });
    expect(res).toEqual({ taskId: "t-old", created: false });
    expect(h.checkEpicForCreate).not.toHaveBeenCalled();
    expect(h.prepareCustomFieldValues).not.toHaveBeenCalled();
    expect(h.applyCardTemplate).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });
});

describe("createSubtask hooks", () => {
  const parent = () => [
    {
      id: "p1",
      listId: "l1",
      spaceId: "sp-1",
      workspaceId: "ws-1",
      parentTaskId: null,
    },
  ];

  it("runs the custom field and template hooks, never the epic check, after the ref lookup", async () => {
    h.selectQueue.push(parent(), [{ id: "s-todo" }], []);
    const res = await createSubtask(actor(), {
      parentTaskId: "p1",
      title: "Sub",
      externalRef: "R-1",
      customFields: [{ field: "sev", value: "high" }],
    });
    expect(res).toEqual({ taskId: expect.any(String), created: true });
    expect(h.checkEpicForCreate).not.toHaveBeenCalled();
    const selects = vi.mocked(db.select).mock.invocationCallOrder;
    expect(lastCallOrder(h.prepareCustomFieldValues)).toBeGreaterThan(
      selects[selects.length - 1]
    );
    expect(lastCallOrder(h.applyCardTemplate)).toBeGreaterThan(
      lastCallOrder(h.prepareCustomFieldValues)
    );
    expect(h.prepareCustomFieldValues).toHaveBeenCalledWith(
      expect.anything(),
      { workspaceId: "ws-1", spaceId: "sp-1", listId: "l1" },
      [{ field: "sev", value: "high" }]
    );
    expect(h.applyCardTemplate.mock.calls[0][0]).toMatchObject({
      workspaceId: "ws-1",
      spaceId: "sp-1",
      type: "task",
      priority: "NONE",
    });
  });

  it("a hook error is returned and nothing is inserted", async () => {
    const answer = {
      error: "This card type's template needs more: see missing.",
      code: "TEMPLATE_REQUIREMENTS",
      missing: [{ kind: "section", name: "Steps to reproduce" }],
    };
    h.selectQueue.push(parent(), [{ id: "s-todo" }]);
    h.applyCardTemplate.mockResolvedValue(answer);
    const res = await createSubtask(actor(), {
      parentTaskId: "p1",
      title: "Sub",
    });
    expect(res).toEqual(answer);
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    expect(h.txInserts).toHaveLength(0);
  });

  it("inserts the field values inside the transaction after the gate, and the template description replaces the given one", async () => {
    h.selectQueue.push(parent(), [{ id: "s-todo" }]);
    const templated = { type: "doc", content: [{ type: "paragraph" }] };
    h.prepareCustomFieldValues.mockResolvedValue({
      ok: true,
      values: FIELD_VALUES,
    });
    h.applyCardTemplate.mockResolvedValue({ ok: true, description: templated });
    const res = await createSubtask(actor(), {
      parentTaskId: "p1",
      title: "Sub",
      description: { type: "doc", content: [] },
    });
    const { taskId } = res as { taskId: string };
    expect(h.insertCustomFieldValues).toHaveBeenCalledExactlyOnceWith(
      tx,
      taskId,
      FIELD_VALUES
    );
    expect(h.order[0]).toBe("capacity");
    expect(h.order.at(-1)).toBe("fields");
    expect(h.txInserts[0].values).toMatchObject({ description: templated });
  });

  it("a subtask without a description keeps the insert payload free of one", async () => {
    h.selectQueue.push(parent(), [{ id: "s-todo" }]);
    await createSubtask(actor(), { parentTaskId: "p1", title: "Sub" });
    expect(h.txInserts[0].values).not.toHaveProperty("description");
  });

  it("a repeated ref returns before any hook runs", async () => {
    h.selectQueue.push(
      parent(),
      [{ id: "s-todo" }],
      [{ id: "t-old", isArchived: false, parentTaskId: "p1" }]
    );
    const res = await createSubtask(actor(), {
      parentTaskId: "p1",
      title: "Sub",
      externalRef: "R-1",
    });
    expect(res).toEqual({ taskId: "t-old", created: false });
    expect(h.prepareCustomFieldValues).not.toHaveBeenCalled();
    expect(h.applyCardTemplate).not.toHaveBeenCalled();
  });
});
