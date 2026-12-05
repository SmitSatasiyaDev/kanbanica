import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

type SelectCall = {
  fields?: Record<string, unknown>;
  from?: unknown;
  joins: unknown[];
  where?: unknown;
  orderBy?: unknown[];
  limit?: number;
};
type UpdateCall = { table: unknown; set?: unknown; where?: unknown };

const h = vi.hoisted(() => ({
  queue: [] as unknown[][],
  calls: [] as unknown[],
  updates: [] as unknown[],
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
}));

// A select chain fed from a queue that records fields, joins, where, order and
// limit. The shared db mock never evaluates WHERE, so guards are asserted on
// the rendered SQL.
vi.mock("@/lib/db", () => {
  const select = (fields?: Record<string, unknown>) => {
    const rows = h.queue.shift() ?? [];
    const call: SelectCall = { fields, joins: [] };
    h.calls.push(call);
    const chain: Record<string, unknown> = {};
    chain.from = (table: unknown) => {
      call.from = table;
      return chain;
    };
    for (const m of ["leftJoin", "innerJoin"]) {
      chain[m] = (table: unknown) => {
        call.joins.push(table);
        return chain;
      };
    }
    chain.groupBy = () => chain;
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
  const update = (table: unknown) => {
    const call: UpdateCall = { table };
    h.updates.push(call);
    const chain: Record<string, unknown> = {};
    chain.set = (v: unknown) => {
      call.set = v;
      return chain;
    };
    chain.where = (w: unknown) => {
      call.where = w;
      return chain;
    };
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(undefined).then(resolve);
    return chain;
  };
  return { db: { select: vi.fn(select), update: vi.fn(update) } };
});
vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));

import { list, task } from "@/db/schema";
import { EPIC_MEMBERS_CAP } from "@/lib/epics";
import type { Actor } from "@/lib/services/actor";
import {
  applyEpicChange,
  checkEpicChange,
  checkEpicForCreate,
  clearTrashedEpicMembers,
  EPIC_ARCHIVED_ERROR,
  EPIC_IN_EPIC_ERROR,
  EPIC_NOT_EPIC_ERROR,
  EPIC_NOT_FOUND_ERROR,
  EPIC_SUBTASK_MEMBER_ERROR,
  epicIsVisibleSql,
  hasLiveEpicMembers,
  loadEpicProgress,
  loadEpicSummaries,
  loadTaskEpic,
  noEpicSql,
  redactEpicActivity,
  searchEpics,
  writeEpicChange,
} from "@/lib/services/epic-service";
import type { TaskContext } from "@/lib/services/task-context";
import { authz } from "@/test/authz-mock";

const dialect = new PgDialect();
const render = (value: unknown) => dialect.sqlToQuery(value as SQL);
const calls = () => h.calls as SelectCall[];
const whereOf = (n: number) => render(calls()[n].where);

const web: Actor = {
  userId: "u-1",
  name: "Una",
  email: "una@example.com",
  source: "web",
  scope: "write",
  workspaceId: null,
};
const namedAgent = (grants: Record<string, "view" | "edit" | "full_access">) =>
  ({
    ...web,
    source: "mcp",
    agent: {
      id: "ag-1",
      name: "Bot",
      image: null,
      workspaceId: "ws-1",
      grants,
    },
  }) as Actor;

// The row resolveTaskContext reads first.
const ctxRow = (id: string, over: Record<string, unknown> = {}) => ({
  taskId: id,
  workspaceId: "ws-1",
  taskSpaceId: "sp-B",
  listSpaceId: "sp-B",
  listId: "l-B",
  statusId: null,
  title: id,
  externalRef: null,
  parentTaskId: null,
  workspaceStatus: "ACTIVE",
  ...over,
});
const epicRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  seqNumber: 12,
  title: "Checkout",
  type: "epic",
  parentTaskId: null,
  isArchived: false,
  ...over,
});
const memberCtx: TaskContext = {
  taskId: "m1",
  workspaceId: "ws-1",
  spaceId: "sp-A",
  listId: "l-A",
  statusId: null,
  title: "Card",
  externalRef: null,
};
const plainMember = { type: "task" as const, parentTaskId: null, epicId: null };

beforeEach(() => {
  authz.reset();
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/sp-A": "edit", "ws-1/sp-B": "view" };
  authz.spaces = { "sp-A": "ws-1", "sp-B": "ws-1" };
  h.queue = [];
  h.calls = [];
  h.updates = [];
  h.writeActivityLog.mockReset();
  h.refreshWorkspace.mockReset();
});

describe("epic membership rules", () => {
  it("a member must be top-level and not an epic", async () => {
    expect(
      await checkEpicForCreate(web, {
        workspaceId: "ws-1",
        epicId: "e1",
        isSubtask: true,
        type: "task",
      })
    ).toEqual({ error: EPIC_SUBTASK_MEMBER_ERROR });
    expect(
      await checkEpicForCreate(web, {
        workspaceId: "ws-1",
        epicId: "e1",
        isSubtask: false,
        type: "epic",
      })
    ).toEqual({ error: EPIC_IN_EPIC_ERROR });

    expect(
      await checkEpicChange(web, memberCtx, "e1", {
        ...plainMember,
        parentTaskId: "p1",
      })
    ).toEqual({ error: EPIC_SUBTASK_MEMBER_ERROR });
    expect(
      await checkEpicChange(web, memberCtx, "e1", {
        ...plainMember,
        type: "epic",
      })
    ).toEqual({ error: EPIC_IN_EPIC_ERROR });
    // None of those refusals reached the database.
    expect(h.calls).toHaveLength(0);
  });

  it("a create without an epic passes with no query", async () => {
    expect(
      await checkEpicForCreate(web, {
        workspaceId: "ws-1",
        epicId: null,
        isSubtask: false,
        type: "task",
      })
    ).toEqual({ ok: true });
    expect(h.calls).toHaveLength(0);
  });

  it("the epic must be a live top-level epic in the same workspace", async () => {
    const create = (epicId: string) =>
      checkEpicForCreate(web, {
        workspaceId: "ws-1",
        epicId,
        isSubtask: false,
        type: "task",
      });

    // Another workspace: the same answer as a missing task.
    h.queue = [[ctxRow("e-other", { workspaceId: "ws-2" })]];
    expect(await create("e-other")).toEqual({ error: EPIC_NOT_FOUND_ERROR });

    // Missing or trashed: resolveTaskContext finds nothing.
    h.queue = [[]];
    expect(await create("e-gone")).toEqual({ error: EPIC_NOT_FOUND_ERROR });

    // A task that is not an epic.
    h.queue = [[ctxRow("t9")], [epicRow("t9", { type: "task" })]];
    expect(await create("t9")).toEqual({ error: EPIC_NOT_EPIC_ERROR });

    // The epic row is read with the Trash guard.
    h.calls = [];
    h.queue = [[ctxRow("e1")], [epicRow("e1")]];
    expect(await create("e1")).toEqual({ ok: true });
    const where = whereOf(1);
    expect(where.sql).toContain('"task"."deleted_at" is null');
  });

  it("an archived epic is refused", async () => {
    h.queue = [[ctxRow("e1")], [epicRow("e1", { isArchived: true })]];
    expect(
      await checkEpicForCreate(web, {
        workspaceId: "ws-1",
        epicId: "e1",
        isSubtask: false,
        type: "task",
      })
    ).toEqual({ error: EPIC_ARCHIVED_ERROR });
  });

  it("View on the epic and Edit on the member are needed", async () => {
    // View only on the member's project: Edit is missing.
    authz.perms = { "ws-1/sp-A": "view", "ws-1/sp-B": "view" };
    expect(await checkEpicChange(web, memberCtx, "e1", plainMember)).toEqual({
      error: "Forbidden",
    });
    expect(h.calls).toHaveLength(0);

    // No access at all to the epic's project: it reads as missing.
    authz.perms = { "ws-1/sp-A": "edit" };
    h.queue = [[ctxRow("e1", { taskSpaceId: "sp-C", listSpaceId: "sp-C" })]];
    expect(await checkEpicChange(web, memberCtx, "e1", plainMember)).toEqual({
      error: EPIC_NOT_FOUND_ERROR,
    });
    expect(h.calls).toHaveLength(1);
  });

  it("a named agent without a grant on the epic's project gets Epic not found", async () => {
    const agent = namedAgent({ "sp-A": "edit" });
    h.queue = [[ctxRow("e1")]];
    expect(await checkEpicChange(agent, memberCtx, "e1", plainMember)).toEqual({
      error: EPIC_NOT_FOUND_ERROR,
    });
    // Only the location lookup ran: the epic row was never read.
    expect(h.calls).toHaveLength(1);

    h.calls = [];
    h.queue = [[ctxRow("e1")]];
    expect(await loadTaskEpic(agent, "e1")).toBeNull();
    expect(h.calls).toHaveLength(1);
  });

  it("a card already in that epic changes nothing", async () => {
    const res = await checkEpicChange(web, memberCtx, "e1", {
      ...plainMember,
      epicId: "e1",
    });
    expect(res).toMatchObject({ ok: true, plan: { changed: false } });
    expect(h.calls).toHaveLength(0);
  });
});

describe("retyping an epic", () => {
  it("retyping an epic with live members is refused", async () => {
    h.queue = [[{ id: "m1" }]];
    expect(await hasLiveEpicMembers("e1")).toBe(true);
    const where = whereOf(0);
    expect(where.sql).toContain('"task"."epic_id" = $');
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.params).toContain("e1");

    h.queue = [[]];
    expect(await hasLiveEpicMembers("e1")).toBe(false);
  });

  it("retyping with only trashed members clears them", async () => {
    await clearTrashedEpicMembers("e1");
    expect(h.updates).toHaveLength(1);
    const update = h.updates[0] as UpdateCall;
    expect(update.table).toBe(task);
    expect(update.set).toEqual({ epicId: null });
    const where = render(update.where);
    expect(where.sql).toContain('"task"."epic_id" = $');
    expect(where.sql).toContain('"task"."deleted_at" is not null');
    expect(where.params).toContain("e1");
  });
});

describe("readers", () => {
  it("loadEpicSummaries makes no query for an empty list", async () => {
    expect(await loadEpicSummaries([], ["sp-A"])).toEqual(new Map());
    expect(await loadEpicSummaries(["e1"], [])).toEqual(new Map());
    expect(h.calls).toHaveLength(0);
  });

  it("a trashed epic reads as no epic", async () => {
    h.queue = [[{ id: "e1", seqNumber: 12, title: "Checkout" }]];
    const found = await loadEpicSummaries(["e1", "e1"], ["sp-B"]);
    expect(found.get("e1")).toEqual({
      id: "e1",
      seqNumber: 12,
      title: "Checkout",
    });
    const where = whereOf(0);
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.sql).toContain('"task"."type" = $');
    expect(where.params).toContain("epic");
    // Asked once for the id, however often it was listed.
    expect(where.params.filter((p) => p === "e1")).toHaveLength(1);

    // The detail reader: the epic row is gone, so there is no epic.
    h.queue = [[ctxRow("e1")], []];
    expect(await loadTaskEpic(web, "e1")).toBeNull();
    // A row that is no longer an epic reads the same way.
    h.queue = [[ctxRow("e1")], [epicRow("e1", { type: "task" })]];
    expect(await loadTaskEpic(web, "e1")).toBeNull();
  });

  it("an epic moved to a private project is hidden from a viewer of the old project", async () => {
    // The epic's own project column can be stale or null. Every reader filters
    // on the list's project, the way access checks do.
    h.queue = [[]];
    await loadEpicSummaries(["e1"], ["sp-old"]);
    const [summaries] = calls();
    expect(summaries.joins).toContain(list);
    const where = render(summaries.where);
    expect(where.sql).toContain(
      'coalesce("list"."space_id", "task"."space_id") in ($'
    );
    expect(where.params).toContain("sp-old");

    // The same filter on progress, member listing and search.
    authz.perms = { "ws-1/sp-old": "view" };
    authz.spaces = { "sp-old": "ws-1" };
    h.calls = [];
    h.queue = [[{ visible: 1, closed: 0, everyone: 1 }], []];
    await loadEpicProgress(web, "e1", "ws-1");
    h.queue = [[]];
    await searchEpics(web, "ws-1", "check");
    expect(calls()).toHaveLength(3);
    const [count, members, search] = calls();
    for (const call of [count, members, search]) {
      expect(call.joins).toContain(list);
    }
    // The count tells visible members from hidden ones inside its aggregates.
    expect(render(count.fields?.visible).sql).toContain(
      'coalesce("list"."space_id", "task"."space_id") in ($'
    );
    for (const call of [members, search]) {
      expect(render(call.where).sql).toContain(
        'coalesce("list"."space_id", "task"."space_id") in ($'
      );
    }
  });

  it("the no-epic filter and the visibility check share one rule", () => {
    const visible = render(epicIsVisibleSql(["sp-old"]));
    expect(visible.sql).toContain(
      'coalesce("epic_list"."space_id", "epic_row"."space_id") in ($'
    );
    expect(visible.sql).toContain('"epic_row"."deleted_at" is null');
    expect(visible.sql).toContain('"epic_row"."type" = \'epic\'');
    expect(visible.sql).toContain('"epic_row"."id" = "task"."epic_id"');
    expect(visible.params).toEqual(["sp-old"]);
    const none = render(noEpicSql(["sp-old"]));
    expect(none.sql).toContain('"task"."epic_id" is null or not exists');
    expect(render(epicIsVisibleSql([])).sql).toBe("false");
  });
});

describe("loadEpicProgress", () => {
  it("progress counts visible members and hides the rest", async () => {
    authz.perms = { "ws-1/sp-A": "view" };
    h.queue = [
      [{ visible: 3, closed: 1, everyone: 5 }],
      [
        {
          id: "m1",
          seqNumber: 3,
          title: "One",
          statusName: "Done",
          statusColor: "#0a0",
          statusType: "CLOSED",
          projectId: "sp-A",
          projectName: "Alpha",
        },
        {
          id: "m2",
          seqNumber: 4,
          title: "Two",
          statusName: null,
          statusColor: null,
          statusType: null,
          projectId: "sp-A",
          projectName: "Alpha",
        },
      ],
    ];
    const res = await loadEpicProgress(web, "e1", "ws-1");
    expect(res.progress).toEqual({ total: 3, closed: 1, hiddenCount: 2 });
    expect(res.totalMembers).toBe(3);
    expect(res.members).toEqual([
      {
        id: "m1",
        seqNumber: 3,
        title: "One",
        status: { name: "Done", color: "#0a0", type: "CLOSED" },
        projectId: "sp-A",
        projectName: "Alpha",
      },
      {
        id: "m2",
        seqNumber: 4,
        title: "Two",
        status: null,
        projectId: "sp-A",
        projectName: "Alpha",
      },
    ]);
    // Live, non-archived members of this epic, in this workspace.
    const where = whereOf(0);
    expect(where.sql).toContain('"task"."epic_id" = $');
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.sql).toContain('"task"."is_archived" = $');
    expect(where.params).toEqual(expect.arrayContaining(["e1", "ws-1"]));
  });

  it("the member list is capped and ordered, with the total from the count", async () => {
    authz.perms = { "ws-1/sp-A": "view" };
    h.queue = [[{ visible: 450, closed: 100, everyone: 450 }], []];
    const res = await loadEpicProgress(web, "e1", "ws-1");
    expect(res.totalMembers).toBe(450);
    expect(res.progress.total).toBe(450);
    expect(res.members).toEqual([]);
    const [, members] = calls();
    expect(members.limit).toBe(EPIC_MEMBERS_CAP);
    expect(EPIC_MEMBERS_CAP).toBe(200);
    // Status type first (open before active before closed), then the number.
    expect(members.orderBy).toHaveLength(2);
    expect(render(members.orderBy?.[0]).sql).toContain("'CLOSED'");
    expect(render(members.orderBy?.[1]).sql).toContain("seq_number");
  });

  it("no visible members runs no member query", async () => {
    authz.perms = {};
    authz.spaces = {};
    h.queue = [[{ visible: 0, closed: 0, everyone: 2 }]];
    const res = await loadEpicProgress(web, "e1", "ws-1");
    expect(res).toEqual({
      progress: { total: 0, closed: 0, hiddenCount: 2 },
      members: [],
      totalMembers: 0,
    });
    expect(h.calls).toHaveLength(1);
  });
});

describe("searchEpics", () => {
  it("matches live epics by title, escaping % and _", async () => {
    h.queue = [[{ id: "e1", seqNumber: 12, title: "100% done_" }]];
    const res = await searchEpics(web, "ws-1", "100%_");
    expect(res).toEqual([{ id: "e1", seqNumber: 12, title: "100% done_" }]);
    const where = whereOf(0);
    expect(where.sql).toContain('"task"."type" = $');
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.sql).toContain('"task"."title" ilike $');
    expect(where.params).toContain("%100\\%\\_%");
    expect(where.params).toContain("ws-1");
  });

  it("a #number or a bare number also matches the epic's number", async () => {
    h.queue = [[]];
    await searchEpics(web, "ws-1", "#12");
    const where = whereOf(0);
    expect(where.sql).toContain('"task"."seq_number" = $');
    expect(where.params).toContain(12);
  });

  it("limit is 20 by default and never above 50", async () => {
    h.queue = [[], []];
    await searchEpics(web, "ws-1", "x");
    await searchEpics(web, "ws-1", "x", 500);
    expect(calls()[0].limit).toBe(20);
    expect(calls()[1].limit).toBe(50);
  });

  it("a workspace the actor cannot use gives nothing and no query", async () => {
    expect(
      await searchEpics({ ...web, workspaceId: "ws-9" }, "ws-1", "x")
    ).toEqual([]);
    authz.memberships = {};
    authz.perms = {};
    expect(await searchEpics(web, "ws-1", "x")).toEqual([]);
    expect(h.calls).toHaveLength(0);
  });
});

describe("changing an epic", () => {
  it("epic_changed is logged with from and to and refreshes both tasks", async () => {
    h.queue = [
      [{ type: "task", parentTaskId: null, epicId: "e1" }], // the member's row
      [ctxRow("e2")], // the new epic's location
      [epicRow("e2", { seqNumber: 13, title: "Payments" })],
      [ctxRow("e1")], // the old epic, for the log
      [epicRow("e1", { seqNumber: 12, title: "Checkout" })],
    ];

    const res = await applyEpicChange(web, memberCtx, "e2");

    expect(res).toEqual({ ok: true, changed: true });
    expect(h.updates).toHaveLength(1);
    expect((h.updates[0] as UpdateCall).set).toMatchObject({ epicId: "e2" });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "m1",
      "u-1",
      "epic_changed",
      {
        from: "e1",
        to: "e2",
        from_title: "Checkout",
        from_number: 12,
        to_title: "Payments",
        to_number: 13,
      }
    );
    const refreshed = h.refreshWorkspace.mock.calls.map((c) => c[2]?.taskId);
    expect(refreshed.sort()).toEqual(["e1", "e2", "m1"]);
  });

  it("removing a card from its epic logs it and writes null", async () => {
    h.queue = [
      [{ type: "task", parentTaskId: null, epicId: "e1" }],
      [ctxRow("e1")],
      [epicRow("e1")],
    ];
    const res = await applyEpicChange(web, memberCtx, null);
    expect(res).toEqual({ ok: true, changed: true });
    expect((h.updates[0] as UpdateCall).set).toMatchObject({ epicId: null });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "m1",
      "u-1",
      "epic_changed",
      expect.objectContaining({ from: "e1", to: null, to_title: null })
    );
  });

  it("an agent's log row carries the actor source", async () => {
    const agent = namedAgent({ "sp-A": "edit", "sp-B": "view" });
    authz.memberships = { "ws-1": "MEMBER" };
    h.queue = [
      [{ type: "task", parentTaskId: null, epicId: null }],
      [ctxRow("e2")],
      [epicRow("e2")],
    ];
    await applyEpicChange(agent, memberCtx, "e2");
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "m1",
      "u-1",
      "epic_changed",
      expect.objectContaining({ source: "mcp", agentId: "ag-1" })
    );
  });

  it("a refused change writes nothing", async () => {
    h.queue = [
      [{ type: "task", parentTaskId: null, epicId: null }],
      [ctxRow("e2")],
      [epicRow("e2", { isArchived: true })],
    ];
    const res = await applyEpicChange(web, memberCtx, "e2");
    expect(res).toEqual({ error: EPIC_ARCHIVED_ERROR });
    expect(h.updates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("writeEpicChange does nothing for an unchanged plan", async () => {
    await writeEpicChange(web, memberCtx, {
      from: "e1",
      to: "e1",
      fromRef: null,
      toRef: null,
      changed: false,
    });
    expect(h.updates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("applyEpicChange refuses a read-only actor before any query", async () => {
    const res = await applyEpicChange(
      { ...web, source: "mcp", scope: "read" },
      memberCtx,
      "e2"
    );
    expect(res).toEqual({ error: "This token is read-only." });
    expect(h.calls).toHaveLength(0);
    expect(h.updates).toHaveLength(0);
  });
});

describe("joinable epics", () => {
  it("loadEpicSummaries can leave archived epics out", async () => {
    h.queue = [[], []];
    await loadEpicSummaries(["e1"], ["sp-B"]);
    await loadEpicSummaries(["e1"], ["sp-B"], { joinableOnly: true });
    expect(whereOf(0).sql).not.toContain("is_archived");
    expect(whereOf(1).sql).toContain('"task"."is_archived" = $');
    expect(whereOf(1).params).toContain(false);
  });

  it("loadTaskEpic with joinableOnly reads an archived epic as none", async () => {
    h.queue = [[ctxRow("e1")], [epicRow("e1", { isArchived: true })]];
    expect(await loadTaskEpic(web, "e1")).toMatchObject({ id: "e1" });
    h.queue = [[ctxRow("e1")], [epicRow("e1", { isArchived: true })]];
    expect(await loadTaskEpic(web, "e1", { joinableOnly: true })).toBeNull();
  });
});

describe("redactEpicActivity", () => {
  const changed = (value: Record<string, unknown>, id = "a1") => ({
    id,
    eventType: "epic_changed",
    meta: value,
  });
  const meta = {
    from: "e1",
    to: "e2",
    from_title: "Secret old",
    from_number: 3,
    to_title: "Payments",
    to_number: 13,
  };

  it("makes no query when no row is an epic change", async () => {
    const accessible = vi.fn(async () => ["sp-B"]);
    const rows = [
      { id: "a1", eventType: "status_changed", meta: { to: "s1" } },
      { id: "a2", eventType: "task_created", meta: null },
    ];
    expect(await redactEpicActivity(rows, accessible)).toEqual(rows);
    expect(accessible).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);
  });

  it("removes title and number for epics the viewer cannot see, in one query", async () => {
    h.queue = [[{ id: "e2", seqNumber: 13, title: "Payments" }]];
    const first = changed(meta);
    const second = changed(
      { from: null, to: "e1", to_title: "Secret old", to_number: 3 },
      "a2"
    );
    const out = await redactEpicActivity([first, second], async () => ["sp-B"]);

    expect(h.calls).toHaveLength(1);
    expect(render(calls()[0].where).params).toEqual(
      expect.arrayContaining(["e1", "e2", "sp-B"])
    );
    // e1 is hidden: its id, title and number are gone ("hidden" keeps the
    // side truthy so the feed still reads "moved this ... to epic ..."); e2
    // stays whole. An empty side stays empty.
    expect(out[0].meta).toEqual({
      from: "hidden",
      to: "e2",
      to_title: "Payments",
      to_number: 13,
    });
    expect(out[1].meta).toEqual({ from: null, to: "hidden" });
    // The rows that came in are not changed.
    expect(first.meta).toEqual(meta);
  });

  it("an epic that moved to a private project loses its title everywhere", async () => {
    h.queue = [[]];
    const [row] = await redactEpicActivity([changed(meta)], ["sp-old"]);
    expect(row.meta).toEqual({ from: "hidden", to: "hidden" });
    // The lookup is the live-epic reader, limited to the viewer's projects.
    expect(render(calls()[0].where).sql).toContain(
      'coalesce("list"."space_id", "task"."space_id") in ($'
    );
  });

  it("no accessible project hides every title without a query", async () => {
    const [row] = await redactEpicActivity([changed(meta)], []);
    expect(row.meta).toEqual({ from: "hidden", to: "hidden" });
    expect(h.calls).toHaveLength(0);
  });
});
