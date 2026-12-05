import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { where?: unknown; orderBy?: unknown[]; limit?: number };

const h = vi.hoisted(() => ({
  queue: [] as unknown[][],
  calls: [] as {
    where?: unknown;
    orderBy?: unknown[];
    limit?: number;
  }[],
  loadAgentAssignees: vi.fn(),
}));

// A local select chain that records the where / orderBy / limit of each query,
// fed from a queue. The shared db mock never evaluates WHERE, so the guards are
// asserted on the rendered SQL.
vi.mock("@/lib/db", () => {
  const select = () => {
    const rows = h.queue.shift() ?? [];
    const call: Call = {};
    h.calls.push(call);
    const chain: Record<string, unknown> = {};
    for (const m of ["from", "leftJoin", "innerJoin", "groupBy"]) {
      chain[m] = () => chain;
    }
    chain.where = (w: unknown) => {
      call.where = w;
      return chain;
    };
    chain.orderBy = (...o: unknown[]) => {
      call.orderBy = o;
      return chain;
    };
    chain.limit = (n: number) => {
      call.limit = n;
      return chain;
    };
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (
      resolve: (v: unknown) => unknown,
      reject?: (e: unknown) => unknown
    ) => Promise.resolve(rows).then(resolve, reject);
    return chain;
  };
  return { db: { select: vi.fn(select) } };
});
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/services/agent-assignment-service", () => ({
  loadAgentAssigneesByTask: h.loadAgentAssignees,
}));

import { SESSION_UNAVAILABLE_ERROR } from "@/lib/agent-sessions";
import type { Actor } from "@/lib/services/actor";
import { INVALID_CURSOR_ERROR, readCursor } from "@/lib/services/cursor";
import type { ListTasksFilters } from "@/lib/services/task-list-service";
import {
  DEFAULT_LIST_TASKS_LIMIT,
  LIST_TASKS_ASSIGNEE_ERROR,
  LIST_TASKS_POSITION_ERROR,
  LIST_TASKS_SCOPE_ERROR,
  LIST_TASKS_UPDATED_SINCE_ERROR,
  listTasks,
  MAX_LIST_TASKS_LIMIT,
} from "@/lib/services/task-list-service";
import { authz, listRow, spaceRow } from "@/test/authz-mock";

const dialect = new PgDialect();
const render = (value: unknown) => dialect.sqlToQuery(value as SQL);

// The task query: the one whose where clause scopes by the task's workspace.
// The context lookups (list, project) are limited selects too, but never
// touch the task table.
const mainCall = () =>
  h.calls.find(
    (c) =>
      c.limit !== undefined &&
      !!c.where &&
      render(c.where).sql.includes('"task"."workspace_id"')
  );
const mainWhere = () => {
  const call = mainCall();
  if (!call?.where) {
    throw new Error("no task query ran");
  }
  return render(call.where);
};

const actor = (o: Partial<Actor> = {}): Actor => ({
  userId: "u-1",
  name: "Una",
  email: "una@example.com",
  source: "mcp",
  scope: "write",
  workspaceId: null,
  ...o,
});

const taskRow = (o: Record<string, unknown> = {}) => ({
  id: "t1",
  seqNumber: 7,
  title: "Fix login",
  type: "bug",
  statusId: "s1",
  statusName: "Todo",
  statusType: "OPEN",
  statusRole: "todo",
  priority: "HIGH",
  dueDateStart: null,
  dueDateEnd: "2026-12-10",
  externalRef: "gh-12",
  parentTaskId: null,
  spaceId: "sp-1",
  spaceName: "Web",
  listId: "l1",
  listName: "Backlog",
  workspaceId: "ws-1",
  isArchived: false,
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  updatedAt: new Date("2026-12-05T10:00:00.000Z"),
  createdKey: "2026-12-01 10:00:00+00",
  updatedKey: "2026-12-05 10:00:00+00",
  statusSort: 1000,
  orderIndex: 3,
  ...o,
});

const workspaceScope = { workspaceId: "ws-1" };

// Queue for a workspace-scope call: the page, then (for a non-empty page) the
// tag and assignee batches.
function queueWorkspace(
  rows: unknown[],
  tags: unknown[] = [],
  users: unknown[] = []
) {
  h.queue = rows.length > 0 ? [rows, tags, users] : [rows];
}

beforeEach(() => {
  authz.reset();
  h.queue = [];
  h.calls = [];
  h.loadAgentAssignees.mockReset();
  h.loadAgentAssignees.mockResolvedValue(new Map());
  authz.memberships = { "ws-1": "MEMBER" };
  authz.spaces = { "sp-1": "ws-1", "sp-2": "ws-1" };
  authz.perms = { "ws-1/sp-1": "view", "ws-1/sp-2": "edit" };
});

describe("listTasks: validation", () => {
  it.each<[string, ListTasksFilters]>([
    ["none", {}],
    ["two", { workspaceId: "ws-1", listId: "l1" }],
    ["three", { workspaceId: "ws-1", projectId: "sp-1", listId: "l1" }],
  ])(
    "scope must be exactly one of workspaceId, projectId or listId (%s)",
    async (_name, filters) => {
      expect(await listTasks(actor(), filters)).toEqual({
        error: LIST_TASKS_SCOPE_ERROR,
      });
      expect(h.calls).toHaveLength(0);
    }
  );

  it("position without listId is refused before any query", async () => {
    expect(
      await listTasks(actor(), { ...workspaceScope, orderBy: "position" })
    ).toEqual({ error: LIST_TASKS_POSITION_ERROR });
    expect(
      await listTasks(actor(), { projectId: "sp-1", orderBy: "position" })
    ).toEqual({ error: LIST_TASKS_POSITION_ERROR });
    expect(h.calls).toHaveLength(0);
  });

  it("assigneeId with unassigned is refused", async () => {
    expect(
      await listTasks(actor(), {
        ...workspaceScope,
        assigneeId: "u-2",
        unassigned: true,
      })
    ).toEqual({ error: LIST_TASKS_ASSIGNEE_ERROR });
    expect(h.calls).toHaveLength(0);
  });

  it("a cursor of another order kind is Invalid cursor", async () => {
    const { encodeCursor } = await import("@/lib/services/cursor");
    const updated = encodeCursor("tasks_updated", {
      u: "2026-12-05 10:00:00+00",
      id: "t1",
    });
    expect(
      await listTasks(actor(), {
        ...workspaceScope,
        orderBy: "created",
        cursor: updated,
      })
    ).toEqual({ error: INVALID_CURSOR_ERROR });
    expect(
      await listTasks(actor(), { ...workspaceScope, cursor: "not-a-cursor" })
    ).toEqual({ error: INVALID_CURSOR_ERROR });
    expect(h.calls).toHaveLength(0);
  });

  it.each([
    ["updated", "tasks_updated", "u"],
    ["created", "tasks_created", "c"],
  ] as const)(
    "a %s cursor with a timestamp that is not a real instant is Invalid cursor, before any query",
    async (orderBy, kind, key) => {
      const { encodeCursor } = await import("@/lib/services/cursor");
      const forged = encodeCursor(kind, {
        [key]: "2026-13-45 99:99:99",
        id: "t1",
      });
      expect(
        await listTasks(actor(), { ...workspaceScope, orderBy, cursor: forged })
      ).toEqual({ error: INVALID_CURSOR_ERROR });
      expect(h.calls).toHaveLength(0);
    }
  );

  it("agentAssigneeId me without an agent identity is the no-session error", async () => {
    expect(
      await listTasks(actor(), { ...workspaceScope, agentAssigneeId: "me" })
    ).toEqual({ error: SESSION_UNAVAILABLE_ERROR });
    expect(h.calls).toHaveLength(0);
  });

  it("an updatedSince that is not a date is refused before any query", async () => {
    expect(
      await listTasks(actor(), { ...workspaceScope, updatedSince: "yesterday" })
    ).toEqual({ error: LIST_TASKS_UPDATED_SINCE_ERROR });
    expect(h.calls).toHaveLength(0);
  });
});

describe("listTasks: scope and access", () => {
  it("a list the actor can't view reads List not found", async () => {
    authz.perms = {};
    h.queue = [
      [listRow({ listId: "l1", spaceId: "sp-9", workspaceId: "ws-1" })],
    ];
    expect(await listTasks(actor(), { listId: "l1" })).toEqual({
      error: "List not found",
    });
    h.queue = [[]];
    expect(await listTasks(actor(), { listId: "missing" })).toEqual({
      error: "List not found",
    });
    // Only the context lookups ran, never a task query.
    expect(mainCall()).toBeUndefined();
  });

  it("a project the actor can't view reads Project not found", async () => {
    h.queue = [[spaceRow({ spaceId: "sp-9", workspaceId: "ws-1" })]];
    expect(await listTasks(actor(), { projectId: "sp-9" })).toEqual({
      error: "Project not found",
    });
    expect(mainCall()).toBeUndefined();
  });

  it("a workspace the token can't use reads Workspace not found", async () => {
    expect(
      await listTasks(actor({ workspaceId: "ws-2" }), workspaceScope)
    ).toEqual({ error: "Workspace not found" });
    expect(h.calls).toHaveLength(0);
  });

  it("a named agent never sees ungranted projects", async () => {
    const agent = {
      id: "ag-1",
      name: "Bot",
      image: null,
      workspaceId: "ws-1",
      grants: { "sp-1": "view" as const },
    };
    queueWorkspace([]);
    await listTasks(actor({ agent }), workspaceScope);
    const { sql, params } = mainWhere();
    expect(sql).toContain(
      'coalesce("list"."space_id", "task"."space_id") in ('
    );
    expect(params).toContain("sp-1");
    expect(params).not.toContain("sp-2");

    // An ungranted list reads List not found, though the owner could see it.
    h.calls = [];
    h.queue = [
      [listRow({ listId: "l2", spaceId: "sp-2", workspaceId: "ws-1" })],
    ];
    expect(await listTasks(actor({ agent }), { listId: "l2" })).toEqual({
      error: "List not found",
    });
    expect(mainCall()).toBeUndefined();
  });

  it("no accessible projects: no task query", async () => {
    authz.perms = {};
    authz.spaces = {};
    expect(await listTasks(actor(), workspaceScope)).toEqual({
      ok: true,
      tasks: [],
      nextCursor: null,
    });
    expect(h.calls).toHaveLength(0);
  });

  it("a list scope filters by the list and the list's own project", async () => {
    h.queue = [
      [listRow({ listId: "l1", spaceId: "sp-1", workspaceId: "ws-1" })],
      [],
    ];
    await listTasks(actor(), { listId: "l1" });
    const { sql, params } = mainWhere();
    expect(sql).toContain('"task"."list_id" = $');
    expect(params).toContain("l1");
    expect(params).toContain("sp-1");
    expect(params).toContain("ws-1");
  });

  it("a project scope filters by the project and not by list", async () => {
    h.queue = [[spaceRow({ spaceId: "sp-1", workspaceId: "ws-1" })], []];
    await listTasks(actor(), { projectId: "sp-1" });
    const { sql, params } = mainWhere();
    expect(sql).not.toContain('"task"."list_id" = $');
    expect(params).toContain("sp-1");
    expect(params).toContain("ws-1");
  });

  // An archived project can still be read by id: only the workspace scope
  // leaves archived projects out (unless includeArchived is set).
  describe("an archived project", () => {
    beforeEach(() => {
      authz.archived = ["sp-1"];
    });

    it("can be read at list scope", async () => {
      h.queue = [
        [listRow({ listId: "l1", spaceId: "sp-1", workspaceId: "ws-1" })],
        [taskRow()],
        [],
        [],
      ];
      const res = await listTasks(actor(), { listId: "l1" });
      expect(res).toMatchObject({ ok: true });
      expect("tasks" in res && res.tasks.map((t) => t.id)).toEqual(["t1"]);
      expect(mainWhere().params).toContain("sp-1");
    });

    it("can be read at project scope", async () => {
      h.queue = [
        [spaceRow({ spaceId: "sp-1", workspaceId: "ws-1" })],
        [taskRow()],
        [],
        [],
      ];
      const res = await listTasks(actor(), { projectId: "sp-1" });
      expect(res).toMatchObject({ ok: true });
      expect("tasks" in res && res.tasks.map((t) => t.id)).toEqual(["t1"]);
      expect(mainWhere().params).toContain("sp-1");
    });

    it("is left out of the workspace scope by default", async () => {
      queueWorkspace([]);
      await listTasks(actor(), workspaceScope);
      const { params } = mainWhere();
      expect(params).toContain("sp-2");
      expect(params).not.toContain("sp-1");
    });

    it("is included in the workspace scope with includeArchived", async () => {
      queueWorkspace([]);
      await listTasks(actor(), { ...workspaceScope, includeArchived: true });
      const { params } = mainWhere();
      expect(params).toContain("sp-1");
      expect(params).toContain("sp-2");
    });

    it("with includeArchived a named agent still sees only its granted projects", async () => {
      queueWorkspace([]);
      await listTasks(
        actor({
          agent: {
            id: "ag-1",
            name: "Bot",
            image: null,
            workspaceId: "ws-1",
            grants: { "sp-1": "view" },
          },
        }),
        { ...workspaceScope, includeArchived: true }
      );
      const { params } = mainWhere();
      expect(params).toContain("sp-1");
      expect(params).not.toContain("sp-2");
    });

    it("includeArchived with only archived projects still queries them", async () => {
      authz.archived = ["sp-1", "sp-2"];
      queueWorkspace([]);
      await listTasks(actor(), { ...workspaceScope, includeArchived: true });
      const { params } = mainWhere();
      expect(params).toEqual(expect.arrayContaining(["sp-1", "sp-2"]));
    });
  });
});

describe("listTasks: filters", () => {
  it("defaults: top-level, OPEN and ACTIVE with statusless as OPEN, archived left out", async () => {
    queueWorkspace([]);
    await listTasks(actor(), workspaceScope);
    const { sql, params } = mainWhere();
    expect(sql).toContain('"task"."workspace_id" = $');
    expect(sql).toContain('"task"."deleted_at" is null');
    expect(sql).toContain('"task"."parent_task_id" is null');
    expect(sql).toContain('"task"."is_archived" = $');
    expect(sql).toContain(
      '"task"."list_id" is null or "list"."is_archived" = $'
    );
    expect(sql).toContain('"list_status"."type" in (');
    expect(sql).toContain('"task"."status_id" is null');
    expect(params).toEqual(expect.arrayContaining(["OPEN", "ACTIVE", false]));
    expect(params).not.toContain("CLOSED");
  });

  it("statusTypes without OPEN leaves statusless tasks out", async () => {
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, statusTypes: ["CLOSED"] });
    const { sql, params } = mainWhere();
    expect(sql).toContain('"list_status"."type" in (');
    expect(sql).not.toContain('"task"."status_id" is null');
    expect(sql).toContain("false");
    expect(params).toContain("CLOSED");
    expect(params).not.toContain("OPEN");
  });

  it("statusIds overrides the status-type default", async () => {
    queueWorkspace([]);
    await listTasks(actor(), {
      ...workspaceScope,
      statusIds: ["s1", "s2"],
      statusTypes: ["CLOSED"],
    });
    const { sql, params } = mainWhere();
    expect(sql).toContain('"task"."status_id" in (');
    expect(sql).not.toContain('"list_status"."type" in (');
    expect(params).toEqual(expect.arrayContaining(["s1", "s2"]));
    expect(params).not.toContain("CLOSED");
  });

  it("statusRoles filters by role and skips the default type filter", async () => {
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, statusRoles: ["done"] });
    const { sql, params } = mainWhere();
    expect(sql).toContain('"list_status"."role" in (');
    expect(sql).not.toContain('"list_status"."type" in (');
    expect(params).toContain("done");
    expect(params).not.toContain("OPEN");
  });

  it("statusRoles with explicit statusTypes applies both", async () => {
    queueWorkspace([]);
    await listTasks(actor(), {
      ...workspaceScope,
      statusRoles: ["blocked"],
      statusTypes: ["ACTIVE"],
    });
    const { sql } = mainWhere();
    expect(sql).toContain('"list_status"."role" in (');
    expect(sql).toContain('"list_status"."type" in (');
  });

  it("externalRef finds subtasks and closed tasks, but not archived ones", async () => {
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, externalRef: "gh-12" });
    const { sql, params } = mainWhere();
    expect(sql).toContain('"task"."external_ref" = $');
    expect(params).toContain("gh-12");
    expect(sql).not.toContain('"task"."parent_task_id" is null');
    expect(sql).not.toContain('"list_status"."type" in (');
    expect(sql).toContain('"task"."is_archived" = $');
  });

  it("externalRef still honors an explicit includeSubtasks false", async () => {
    queueWorkspace([]);
    await listTasks(actor(), {
      ...workspaceScope,
      externalRef: "gh-12",
      includeSubtasks: false,
    });
    expect(mainWhere().sql).toContain('"task"."parent_task_id" is null');
  });

  it("includeSubtasks drops the top-level guard", async () => {
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, includeSubtasks: true });
    expect(mainWhere().sql).not.toContain('"task"."parent_task_id" is null');
  });

  it("parentTaskId lists the children of one task", async () => {
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, parentTaskId: "t-parent" });
    const { sql, params } = mainWhere();
    expect(sql).toContain('"task"."parent_task_id" = $');
    expect(sql).not.toContain('"task"."parent_task_id" is null');
    expect(params).toContain("t-parent");
  });

  it("includeArchived drops both archive guards", async () => {
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, includeArchived: true });
    const { sql } = mainWhere();
    expect(sql).not.toContain('"task"."is_archived"');
    expect(sql).not.toContain('"list"."is_archived"');
  });

  it("types, tags, externalRef and updatedSince build their conditions", async () => {
    queueWorkspace([]);
    await listTasks(actor(), {
      ...workspaceScope,
      types: ["bug", "chore"],
      tagNames: ["API", "Db"],
      externalRef: "gh-12",
      updatedSince: "2026-12-01T00:00:00.000Z",
    });
    const { sql, params } = mainWhere();
    expect(sql).toContain('"task"."type" in (');
    expect(params).toEqual(expect.arrayContaining(["bug", "chore"]));
    expect(sql).toContain('"task_tag"');
    expect(sql).toContain('lower("tag"."name") in (');
    expect(sql).toContain('"tag"."workspace_id" = $');
    expect(params).toEqual(expect.arrayContaining(["api", "db"]));
    expect(sql).toContain('"task"."external_ref" = $');
    expect(sql).toContain('"task"."updated_at" >= $');
    expect(params).toContain("2026-12-01T00:00:00.000Z");
  });

  it("tag names are trimmed and lowercased before the match", async () => {
    queueWorkspace([]);
    await listTasks(actor(), {
      ...workspaceScope,
      tagNames: ["  API ", "\tDb\n", "Needs Review"],
    });
    const { sql, params } = mainWhere();
    expect(sql).toContain('lower("tag"."name") in (');
    expect(params).toEqual(
      expect.arrayContaining(["api", "db", "needs review"])
    );
    expect(params).not.toContain("  API ");
    expect(params).not.toContain("API");
  });

  it("empty arrays are no filter", async () => {
    queueWorkspace([]);
    await listTasks(actor(), {
      ...workspaceScope,
      statusIds: [],
      statusTypes: [],
      statusRoles: [],
      types: [],
      tagNames: [],
    });
    const { sql } = mainWhere();
    expect(sql).not.toContain('"task"."status_id" in (');
    expect(sql).not.toContain('"list_status"."role" in (');
    expect(sql).not.toContain('"task"."type" in (');
    expect(sql).not.toContain('"task_tag"');
    // The default OPEN and ACTIVE filter still applies.
    expect(sql).toContain('"list_status"."type" in (');
  });

  it("assigneeId me is the token user; agentAssigneeId me is the session", async () => {
    queueWorkspace([]);
    await listTasks(
      actor({
        agent: {
          id: "ag-1",
          name: "Bot",
          image: null,
          workspaceId: "ws-1",
          grants: { "sp-1": "view" },
        },
        session: {
          id: "sess-1",
          name: "Claude Code",
          label: null,
          parentAgentId: "ag-1",
          hasWritten: false,
        },
      }),
      { ...workspaceScope, assigneeId: "me", agentAssigneeId: "me" }
    );
    const { sql, params } = mainWhere();
    expect(sql).toContain('"task_assignee"');
    expect(sql).toContain('"task_agent_assignee"');
    expect(params).toContain("u-1");
    expect(params).toContain("sess-1");
    expect(params).not.toContain("ag-1");
  });

  it("agentAssigneeId me falls back to the named agent without a session", async () => {
    queueWorkspace([]);
    await listTasks(
      actor({
        agent: {
          id: "ag-1",
          name: "Bot",
          image: null,
          workspaceId: "ws-1",
          grants: { "sp-1": "view" },
        },
      }),
      { ...workspaceScope, agentAssigneeId: "me" }
    );
    expect(mainWhere().params).toContain("ag-1");
  });

  it("an explicit assigneeId and agentAssigneeId are used as given", async () => {
    queueWorkspace([]);
    await listTasks(actor(), {
      ...workspaceScope,
      assigneeId: "u-9",
      agentAssigneeId: "ag-9",
    });
    const { params } = mainWhere();
    expect(params).toEqual(expect.arrayContaining(["u-9", "ag-9"]));
  });

  it("unassigned means no person assignee row", async () => {
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, unassigned: true });
    const { sql } = mainWhere();
    expect(sql).toContain("not exists");
    expect(sql).toContain('"task_assignee"');
  });
});

describe("listTasks: order and paging", () => {
  describe("pages with nextCursor in each order", () => {
    const rows = [
      taskRow({ id: "t3", statusSort: 1000, orderIndex: 1 }),
      taskRow({ id: "t2", statusSort: 1000, orderIndex: 2 }),
      taskRow({
        id: "t1",
        statusSort: 2000,
        orderIndex: 5,
        updatedKey: "2026-12-04 09:00:00+00",
        createdKey: "2026-11-30 09:00:00+00",
      }),
    ];
    const cases = [
      {
        scope: { workspaceId: "ws-1" } as ListTasksFilters,
        orderBy: "updated" as const,
        order: '"task"."updated_at" desc, "task"."id" desc',
        kind: "tasks_updated" as const,
        cursor: { u: "2026-12-05 10:00:00+00", id: "t2" },
      },
      {
        scope: { workspaceId: "ws-1" } as ListTasksFilters,
        orderBy: "created" as const,
        order: '"task"."created_at" desc, "task"."id" desc',
        kind: "tasks_created" as const,
        cursor: { c: "2026-12-01 10:00:00+00", id: "t2" },
      },
      {
        scope: { listId: "l1" } as ListTasksFilters,
        orderBy: "position" as const,
        order:
          'coalesce("list_status"."order_index", 2147483647) asc, "task"."order_index" asc, "task"."id" asc',
        kind: "tasks_position" as const,
        cursor: { s: 1000, o: 2, id: "t2" },
      },
    ];
    it.each(cases)("$orderBy", async (c) => {
      h.queue = [
        ...(c.scope.listId
          ? [[listRow({ listId: "l1", spaceId: "sp-1", workspaceId: "ws-1" })]]
          : []),
        rows,
        [],
        [],
      ];
      const res = await listTasks(actor(), {
        ...c.scope,
        orderBy: c.orderBy,
        limit: 2,
      });
      expect(res).toMatchObject({ ok: true });
      if (!("tasks" in res)) {
        throw new Error("expected a page");
      }
      expect(res.tasks.map((t) => t.id)).toEqual(["t3", "t2"]);
      expect(mainCall()?.limit).toBe(3);
      const order = (mainCall()?.orderBy ?? []).map((o) => render(o).sql);
      expect(order.join(", ")).toBe(c.order);
      expect(res.nextCursor).not.toBeNull();
      // The cursor sits on the last item returned (t2), not the extra row.
      expect(readCursor(c.kind, res.nextCursor as string)).toEqual(c.cursor);
    });
  });

  it("a last page has no nextCursor", async () => {
    queueWorkspace([taskRow({ id: "t1" })]);
    const res = await listTasks(actor(), { ...workspaceScope, limit: 5 });
    expect(res).toMatchObject({ ok: true, nextCursor: null });
  });

  it("an updated cursor adds a keyset condition on update time and id", async () => {
    const { encodeCursor } = await import("@/lib/services/cursor");
    queueWorkspace([]);
    await listTasks(actor(), {
      ...workspaceScope,
      cursor: encodeCursor("tasks_updated", {
        u: "2026-12-05 10:00:00+00",
        id: "t2",
      }),
    });
    const { sql, params } = mainWhere();
    expect(sql).toContain('("task"."updated_at", "task"."id") < ($');
    expect(sql).toContain("::timestamptz");
    expect(params).toEqual(
      expect.arrayContaining(["2026-12-05 10:00:00+00", "t2"])
    );
  });

  it("a created cursor adds a keyset condition on creation time and id", async () => {
    const { encodeCursor } = await import("@/lib/services/cursor");
    queueWorkspace([]);
    await listTasks(actor(), {
      ...workspaceScope,
      orderBy: "created",
      cursor: encodeCursor("tasks_created", {
        c: "2026-12-01 10:00:00+00",
        id: "t2",
      }),
    });
    const { sql, params } = mainWhere();
    expect(sql).toContain('("task"."created_at", "task"."id") < ($');
    expect(params).toEqual(
      expect.arrayContaining(["2026-12-01 10:00:00+00", "t2"])
    );
  });

  it("a position cursor adds a tuple keyset over status order, task order and id", async () => {
    const { encodeCursor } = await import("@/lib/services/cursor");
    h.queue = [
      [listRow({ listId: "l1", spaceId: "sp-1", workspaceId: "ws-1" })],
      [],
    ];
    await listTasks(actor(), {
      listId: "l1",
      orderBy: "position",
      cursor: encodeCursor("tasks_position", { s: 1000, o: 2, id: "t2" }),
    });
    const { sql, params } = mainWhere();
    expect(sql).toContain('coalesce("list_status"."order_index", 2147483647)');
    expect(sql).toContain(', "task"."order_index", "task"."id") > ($');
    expect(params).toEqual(expect.arrayContaining([1000, 2, "t2"]));
  });

  it("clamps the page size", async () => {
    queueWorkspace([]);
    await listTasks(actor(), workspaceScope);
    expect(mainCall()?.limit).toBe(DEFAULT_LIST_TASKS_LIMIT + 1);

    h.calls = [];
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, limit: 10_000 });
    expect(mainCall()?.limit).toBe(MAX_LIST_TASKS_LIMIT + 1);

    h.calls = [];
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, limit: 0 });
    expect(mainCall()?.limit).toBe(2);
  });
});

describe("listTasks: items", () => {
  it("items carry tags, assignees and agentAssignees with working", async () => {
    queueWorkspace(
      [
        taskRow({ id: "t1" }),
        taskRow({
          id: "t2",
          statusId: null,
          parentTaskId: "t1",
          listId: null,
          listName: null,
          type: "task",
        }),
      ],
      [
        { taskId: "t1", name: "api" },
        { taskId: "t1", name: "db" },
      ],
      [{ taskId: "t1", userId: "u-2", name: "Bo" }]
    );
    const when = new Date("2026-12-05T09:00:00.000Z");
    h.loadAgentAssignees.mockResolvedValue(
      new Map([
        [
          "t1",
          [
            {
              agentId: "ag-1",
              name: "Bot",
              working: {
                since: when,
                lastSeenAt: when,
                note: null,
                live: true,
              },
            },
            {
              agentId: "ag-2",
              name: "Old",
              working: {
                since: when,
                lastSeenAt: when,
                note: null,
                live: false,
              },
            },
            { agentId: "ag-3", name: "Idle", working: null },
          ],
        ],
      ])
    );
    const res = await listTasks(actor(), workspaceScope);
    if (!("tasks" in res)) {
      throw new Error("expected a page");
    }
    expect(h.loadAgentAssignees).toHaveBeenCalledWith(["t1", "t2"]);
    expect(res.tasks[0]).toEqual({
      id: "t1",
      seqNumber: 7,
      title: "Fix login",
      type: "bug",
      status: { id: "s1", name: "Todo", type: "OPEN", role: "todo" },
      priority: "HIGH",
      dueDateStart: null,
      dueDateEnd: "2026-12-10",
      externalRef: "gh-12",
      parentTaskId: null,
      project: { id: "sp-1", name: "Web" },
      list: { id: "l1", name: "Backlog" },
      workspaceId: "ws-1",
      epicId: null,
      tags: ["api", "db"],
      assignees: [{ userId: "u-2", name: "Bo" }],
      agentAssignees: [
        { id: "ag-1", name: "Bot", working: true },
        { id: "ag-2", name: "Old", working: false },
        { id: "ag-3", name: "Idle", working: false },
      ],
      archived: false,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-05T10:00:00.000Z",
    });
    // A task with no status, no list and no relations still has every field.
    expect(res.tasks[1]).toMatchObject({
      id: "t2",
      status: null,
      list: null,
      parentTaskId: "t1",
      tags: [],
      assignees: [],
      agentAssignees: [],
    });
  });

  it("an empty page runs no batch loads", async () => {
    queueWorkspace([]);
    const res = await listTasks(actor(), workspaceScope);
    expect(res).toEqual({ ok: true, tasks: [], nextCursor: null });
    expect(h.calls).toHaveLength(1);
    expect(h.loadAgentAssignees).not.toHaveBeenCalled();
  });

  it("batch loads cover only the page, not the extra row", async () => {
    queueWorkspace([
      taskRow({ id: "t3" }),
      taskRow({ id: "t2" }),
      taskRow({ id: "t1" }),
    ]);
    await listTasks(actor(), { ...workspaceScope, limit: 2 });
    expect(h.loadAgentAssignees).toHaveBeenCalledWith(["t3", "t2"]);
  });
});

describe("listTasks: epics", () => {
  it("epicId and none filter", async () => {
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, epicId: "e1" });
    const one = mainWhere();
    // The card points at that epic, and the epic reads as a live visible epic.
    expect(one.sql).toContain('"task"."epic_id" = $');
    expect(one.params).toContain("e1");
    expect(one.sql).toContain('"epic_row"."deleted_at" is null');

    h.calls = [];
    queueWorkspace([]);
    await listTasks(actor(), { ...workspaceScope, epicId: "none" });
    const none = mainWhere();
    // No pointer, or a pointer that reads as no epic (trashed, retyped, hidden).
    expect(none.sql).toContain('"task"."epic_id" is null or not exists');
    expect(none.sql).toContain('"epic_row"."deleted_at" is null');
    expect(none.params).not.toContain("none");

    h.calls = [];
    queueWorkspace([]);
    await listTasks(actor(), workspaceScope);
    expect(mainWhere().sql).not.toContain("epic_id");
  });

  it("a project scope checks epics against every project the actor can open", async () => {
    h.queue = [[spaceRow({ spaceId: "sp-1", workspaceId: "ws-1" })], []];
    await listTasks(actor(), { projectId: "sp-1", epicId: "e1" });
    const { params } = mainWhere();
    expect(params).toEqual(expect.arrayContaining(["sp-1", "sp-2"]));
  });

  it("items carry epicId", async () => {
    queueWorkspace(
      [
        taskRow({ id: "t1", epicId: "e1" }),
        taskRow({ id: "t2", epicId: "e-hidden" }),
        taskRow({ id: "t3", epicId: null }),
      ],
      [],
      []
      // Only the epic the actor can see comes back.
    );
    h.queue.push([{ id: "e1", seqNumber: 12, title: "Checkout" }]);
    const res = await listTasks(actor(), workspaceScope);
    if (!("tasks" in res)) {
      throw new Error("expected a page");
    }
    expect(res.tasks.map((t) => [t.id, t.epicId])).toEqual([
      ["t1", "e1"],
      ["t2", null],
      ["t3", null],
    ]);
    const summaries = h.calls[h.calls.length - 1];
    expect(render(summaries.where).params).toEqual(
      expect.arrayContaining(["e1", "e-hidden", "sp-1", "sp-2"])
    );
  });

  it("a page without epics makes no epic query", async () => {
    queueWorkspace([taskRow({ id: "t1" })]);
    await listTasks(actor(), workspaceScope);
    expect(h.calls).toHaveLength(3);
  });
});
