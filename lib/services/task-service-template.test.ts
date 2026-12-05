import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

// createTask and createSubtask run the real card template service here; the
// epic and custom field hooks are stubbed (they have their own tests). The db
// is a select queue that also logs which table each select reads.
const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  selectQueue: [] as unknown[][],
  fromTables: [] as unknown[],
  txInserts: [] as { table: unknown; values: unknown }[],
  requireTaskCapacity: vi.fn(),
  prepareCustomFieldValues: vi.fn(),
  requireEditAccess: vi.fn(),
  createNotifications: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/notifications/create-bulk-notifications", () => ({
  createBulkNotifications: vi.fn(),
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
  requireFullAccess: vi.fn(),
  requireEditAccess: h.requireEditAccess,
  canAccessSpace: vi.fn(async () => true),
  getWorkspaceMembership: vi.fn(async () => ({
    role: "MEMBER",
    status: "ACTIVE",
  })),
  getAccessibleSpaceIds: vi.fn(async () => []),
}));
vi.mock("@/lib/services/epic-service", () => ({
  checkEpicForCreate: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/services/custom-field-service", () => ({
  prepareCustomFieldValues: h.prepareCustomFieldValues,
  insertCustomFieldValues: vi.fn(async () => undefined),
}));

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["leftJoin", "innerJoin", "orderBy", "where"]) {
    chain[m] = () => chain;
  }
  chain.from = (table: unknown) => {
    h.fromTables.push(table);
    return chain;
  };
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

import {
  createSubtask as createSubtaskAction,
  createTask as createTaskAction,
  duplicateTask,
} from "@/app/actions/task";
import { task, taskTemplate } from "@/db/schema";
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

const text = (value: string) => ({ type: "text", text: value });
const heading = (value: string) => ({
  type: "heading",
  attrs: { level: 2 },
  content: [text(value)],
});
const para = (value: string) => ({ type: "paragraph", content: [text(value)] });
const skeleton = {
  type: "doc",
  content: [heading("Steps"), para("Describe the steps")],
};

const template = (over: Record<string, unknown> = {}) => ({
  body: skeleton,
  requiredSections: [],
  requiredFields: [],
  enforce: false,
  ...over,
});

const base = {
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: null,
  title: "New task",
  type: "bug" as const,
};

const taskInsert = () =>
  h.txInserts.find((i) => i.table === task)?.values as
    | Record<string, unknown>
    | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.fromTables.length = 0;
  h.txInserts.length = 0;
  h.getSession.mockResolvedValue({
    user: { id: "u1", name: "Dana", email: "dana@x.io" },
  });
  h.prepareCustomFieldValues.mockResolvedValue({ ok: true, values: [] });
  h.requireEditAccess.mockResolvedValue(null);
  h.requireTaskCapacity.mockResolvedValue({ seqBase: 41 });
});

describe("createTask with a card template", () => {
  it("an empty description gets the template body", async () => {
    h.selectQueue.push([template()]);
    const res = await createTask(actor(), base);
    expect(res).toEqual({ taskId: expect.any(String), created: true });
    expect(h.fromTables).toEqual([taskTemplate]);
    expect(taskInsert()).toMatchObject({ type: "bug", description: skeleton });
  });

  it("keeps a description the caller wrote", async () => {
    const mine = { type: "doc", content: [para("mine")] };
    h.selectQueue.push([template()]);
    await createTask(actor(), { ...base, description: mine });
    expect(taskInsert()).toMatchObject({ description: mine });
  });

  it("creates as before when the type has no template", async () => {
    await createTask(actor(), base);
    expect(taskInsert()).toMatchObject({ description: null });
  });

  it("enforce refuses with missing and writes nothing", async () => {
    h.selectQueue.push([
      template({
        enforce: true,
        requiredSections: ["Steps"],
        requiredFields: ["priority", "assignee"],
      }),
    ]);
    const res = await createTask(actor(), base);
    expect(res).toEqual({
      error: "This card type's template needs more: see missing.",
      code: "TEMPLATE_REQUIREMENTS",
      missing: [
        { kind: "section", name: "Steps" },
        { kind: "field", name: "priority" },
        { kind: "field", name: "assignee" },
      ],
    });
    expect(h.requireTaskCapacity).not.toHaveBeenCalled();
    expect(h.txInserts).toHaveLength(0);
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("enforce lets a complete create through, for every actor", async () => {
    const needs = template({
      enforce: true,
      requiredSections: ["Steps"],
      requiredFields: ["priority"],
    });
    const filled = {
      type: "doc",
      content: [heading("Steps"), para("Press the button twice")],
    };
    const given = { ...base, description: filled, priority: "HIGH" as const };
    h.selectQueue.push([needs]);
    expect(await createTask(actor(), given)).toEqual({
      taskId: expect.any(String),
      created: true,
    });
    h.selectQueue.push([needs]);
    expect(await createTask(actor({ source: "web" }), given)).toEqual({
      taskId: expect.any(String),
      created: true,
    });
  });

  it("a repeated ref returns the existing task before the template check", async () => {
    // List check, landing status, then the ref lookup finds the holder.
    h.selectQueue.push(
      [{ id: "l1" }],
      [{ id: "s-todo" }],
      [{ id: "t-old", isArchived: false, parentTaskId: null }]
    );
    const res = await createTask(actor(), {
      ...base,
      listId: "l1",
      externalRef: "R-1",
    });
    expect(res).toEqual({ taskId: "t-old", created: false });
    expect(h.fromTables).not.toContain(taskTemplate);
    expect(h.txInserts).toHaveLength(0);
  });
});

describe("createSubtask with a card template", () => {
  const parent = [
    {
      id: "p1",
      listId: null,
      spaceId: "sp-1",
      workspaceId: "ws-1",
      parentTaskId: null,
    },
  ];

  it("fills an empty description from the template", async () => {
    h.selectQueue.push(parent, [template()]);
    const res = await createSubtask(actor({ source: "web" }), {
      parentTaskId: "p1",
      title: "Sub",
      type: "bug",
    });
    expect(res).toEqual({ taskId: expect.any(String), created: true });
    expect(taskInsert()).toMatchObject({ description: skeleton });
  });

  it("leaves the description out when there is no template and none was given", async () => {
    h.selectQueue.push(parent);
    await createSubtask(actor({ source: "web" }), {
      parentTaskId: "p1",
      title: "Sub",
    });
    expect(taskInsert()).not.toHaveProperty("description");
  });

  it("enforce refuses a subtask too", async () => {
    h.selectQueue.push(parent, [
      template({ enforce: true, requiredFields: ["tags"] }),
    ]);
    const res = await createSubtask(actor({ source: "web" }), {
      parentTaskId: "p1",
      title: "Sub",
      type: "bug",
    });
    expect(res).toMatchObject({
      code: "TEMPLATE_REQUIREMENTS",
      missing: [{ kind: "field", name: "tags" }],
    });
    expect(h.txInserts).toHaveLength(0);
  });
});

describe("paths that copy existing data are exempt", () => {
  it("duplicateTask, duplicateList and bulkImportTasks are exempt", async () => {
    const original = {
      id: "t1",
      workspaceId: "ws-1",
      spaceId: "sp-1",
      listId: "l1",
      parentTaskId: null,
      statusId: "s1",
      title: "Orig",
      description: null,
      priority: "NONE",
      reporterId: "u1",
      dueDateStart: null,
      dueDateEnd: null,
      orderIndex: 1000,
      isArchived: false,
    };
    h.selectQueue.push([original], [], []);
    const res = await duplicateTask("ws-1", "sp-1", "l1", "t1");
    expect(res).toHaveProperty("taskId");
    expect(h.fromTables).not.toContain(taskTemplate);

    // duplicateList and bulkImportTasks need a long fixture of their own. The
    // template hook lives only in createTask and createSubtask, so a path that
    // never imports task-service cannot reach it (nor the template service).
    for (const file of [
      "app/actions/list.ts",
      "lib/import-export/bulk-import-tasks.ts",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toContain("services/task-service");
      expect(source, file).not.toContain("card-template-service");
    }
  });
});

describe("the web create wrappers", () => {
  it("the web create wrapper returns the message", async () => {
    // The second select (custom field names) finds nothing: the field was
    // deleted since, so it is ignored and not named.
    h.selectQueue.push(
      [
        template({
          enforce: true,
          requiredSections: ["Steps"],
          requiredFields: ["priority", "customField:f1"],
        }),
      ],
      []
    );
    const res = await createTaskAction("ws-1", "sp-1", null, {
      title: "T",
      type: "bug",
    });
    expect(res).toEqual({
      error:
        "This card type's template needs: add your own text under Steps; set Priority.",
    });
    expect(h.txInserts).toHaveLength(0);
  });

  it("the web subtask wrapper returns the message and carries custom fields", async () => {
    h.selectQueue.push(
      [
        {
          id: "p1",
          listId: null,
          spaceId: "sp-1",
          workspaceId: "ws-1",
          parentTaskId: null,
        },
      ],
      [template({ enforce: true, requiredFields: ["dueDate"] })]
    );
    const res = await createSubtaskAction("ws-1", "sp-1", "p1", "Sub", {
      type: "bug",
      customFields: [{ field: "sev", value: "high" }],
    });
    expect(res).toEqual({
      error: "This card type's template needs: set Due date.",
    });
    expect(h.prepareCustomFieldValues).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      [{ field: "sev", value: "high" }]
    );
  });

  it("the web create wrapper passes epicId and customFields to the service", async () => {
    h.selectQueue.push([template()]);
    const res = await createTaskAction("ws-1", "sp-1", null, {
      title: "T",
      type: "bug",
      epicId: "e1",
      customFields: [{ field: "sev", value: "high" }],
    });
    expect(res).toHaveProperty("taskId");
    expect(taskInsert()).toMatchObject({ epicId: "e1" });
    expect(h.prepareCustomFieldValues).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      [{ field: "sev", value: "high" }]
    );
  });
});
