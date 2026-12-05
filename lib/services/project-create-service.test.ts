import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/permissions", async () =>
  (await import("@/test/authz-mock")).permissionsMock()
);
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));

import { list, listStatus, space, spaceMember, workspace } from "@/db/schema";
import { db } from "@/lib/db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";
import { READ_ONLY_ERROR, webActor } from "@/lib/services/actor";
import {
  AGENT_PROJECT_ERROR,
  createList,
  createProject,
  INVALID_TEMPLATE_ERROR,
  nextListOrderIndex,
  PROJECT_ADMIN_ERROR,
} from "@/lib/services/project-create-service";
import {
  COPY_SOURCE_NOT_FOUND,
  DEFAULT_STATUSES,
} from "@/lib/services/status-service";
import {
  STATUS_TEMPLATES,
  TEMPLATE_AND_COPY_ERROR,
} from "@/lib/status-templates";
import { authz, dbState, spaceRow } from "@/test/authz-mock";

const web = webActor({
  user: { id: "u1", name: "Dana", email: "d@x.io" },
});
const mcp: Actor = { ...web, source: "mcp", tokenId: "tok" };
const mcpRead: Actor = { ...mcp, scope: "read" };
const agentWith = (
  grants: Record<string, "view" | "edit" | "full_access">
): Actor => ({
  ...mcp,
  agent: { id: "ag-1", name: "Bot", image: null, workspaceId: "ws-1", grants },
});

const projectInput = {
  workspaceId: "ws-1",
  name: "Roadmap",
  color: "#3B82F6",
  isPrivate: false,
};
const ownSpace = () => spaceRow({ workspaceId: "ws-1", spaceId: "space-A" });

// The row the workspace lock select returns while the workspace exists.
const lockedWorkspace = () => [{ id: "ws-1" }];

// The workspace row lock (the row the task and member limit gates lock) is the
// first select inside the transaction, `before` selects of permission and
// copy-source lookups run ahead of it, and every select after it (duplicate
// name, project count) runs on the transaction handle. That is what makes
// parallel creates take turns.
function expectWorkspaceLockedFirst(before = 0) {
  expect(dbState.selectLog.findIndex((s) => s.inTx)).toBe(before);
  const inTx = dbState.selectLog.slice(before);
  expect(inTx.every((s) => s.inTx)).toBe(true);
  expect(inTx[0].table === workspace).toBe(true);
  expect(inTx[0].lock).toBe("update");
  expect(inTx.slice(1).filter((s) => s.lock)).toEqual([]);
}

beforeEach(() => {
  authz.reset();
  dbState.reset();
  vi.mocked(refreshWorkspace).mockReset();
  authz.memberships = { "ws-1": "MEMBER" };
  authz.perms = { "ws-1/space-A": "full_access" };
  authz.spaces = { "space-A": "ws-1" };
});

describe("createProject", () => {
  it("refuses a read token", async () => {
    const res = await createProject(mcpRead, projectInput);

    expect(res).toEqual({ error: READ_ONLY_ERROR });
    expect(dbState.writes).toEqual([]);
    expect(db.select).not.toHaveBeenCalled();
  });

  it("createProject refuses an agent before any query", async () => {
    authz.memberships = { "ws-1": "OWNER" };

    const res = await createProject(
      agentWith({ "space-A": "full_access" }),
      projectInput
    );

    expect(res).toEqual({ error: AGENT_PROJECT_ERROR });
    expect(AGENT_PROJECT_ERROR).toBe("Agents can't create projects.");
    expect(db.select).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("refuses a MEMBER", async () => {
    authz.memberships = { "ws-1": "MEMBER" };

    const res = await createProject(web, projectInput);

    expect(res).toEqual({ error: PROJECT_ADMIN_ERROR });
    expect(dbState.writes).toEqual([]);
  });

  it("MCP: token restricted to another workspace", async () => {
    authz.memberships = { "ws-1": "OWNER" };

    const res = await createProject(
      { ...mcp, workspaceId: "ws-9" },
      projectInput
    );

    expect(res).toEqual({ error: "Workspace not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("MCP: a restricted token with copyStatusesFrom is refused before any copy read", async () => {
    authz.memberships = { "ws-1": "OWNER" };

    const res = await createProject(
      { ...mcp, workspaceId: "ws-9" },
      { ...projectInput, copyStatusesFrom: "space-S" }
    );

    expect(res).toEqual({ error: "Workspace not found" });
    expect(
      dbState.selectLog.some((s) => s.table === list || s.table === listStatus)
    ).toBe(false);
    expect(dbState.writes).toEqual([]);
  });

  it("MCP: a GUEST with copyStatusesFrom is refused before any copy read", async () => {
    dbState.selectQueue.push([{ workspaceId: "ws-1", role: "GUEST" }]);

    const res = await createProject(mcp, {
      ...projectInput,
      copyStatusesFrom: "space-S",
    });

    expect(res).toEqual({ error: "Workspace not found" });
    expect(
      dbState.selectLog.some((s) => s.table === list || s.table === listStatus)
    ).toBe(false);
    expect(dbState.writes).toEqual([]);
  });

  it("MCP: GUEST gets Workspace not found", async () => {
    dbState.selectQueue.push([{ workspaceId: "ws-1", role: "GUEST" }]);

    const res = await createProject(mcp, projectInput);

    expect(res).toEqual({ error: "Workspace not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("MCP: a non-member gets Workspace not found", async () => {
    const res = await createProject(mcp, projectInput);

    expect(res).toEqual({ error: "Workspace not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("rejects a blank name", async () => {
    authz.memberships = { "ws-1": "OWNER" };

    const res = await createProject(web, { ...projectInput, name: "  " });

    expect(res).toEqual({ error: "Space name is required" });
    expect(dbState.writes).toEqual([]);
  });

  it("duplicate project name", async () => {
    authz.memberships = { "ws-1": "OWNER" };
    dbState.selectQueue.push(lockedWorkspace(), [{ id: "sp-x" }]);

    const res = await createProject(web, projectInput);

    expect(res).toEqual({
      error: 'A space named "Roadmap" already exists in this workspace',
      code: "DUPLICATE_NAME",
    });
    expectWorkspaceLockedFirst();
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("answers Workspace not found when the workspace is gone under the lock", async () => {
    authz.memberships = { "ws-1": "OWNER" };
    dbState.selectQueue.push([]);

    const res = await createProject(web, projectInput);

    expect(res).toEqual({ error: "Workspace not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("OWNER creates project, member row, list and default statuses in one transaction", async () => {
    authz.memberships = { "ws-1": "OWNER" };
    dbState.selectQueue.push(lockedWorkspace(), [], [{ value: 3 }]);

    const res = await createProject(web, {
      ...projectInput,
      name: " Roadmap ",
      logoEmoji: "🚀",
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expectWorkspaceLockedFirst();
    expect(dbState.selectLog).toHaveLength(3);
    expect(dbState.writes.map((w) => [w.op, w.table])).toEqual([
      ["insert", space],
      ["insert", spaceMember],
      ["insert", list],
      ["insert", listStatus],
    ]);
    const [spaceW, memberW, listW, statusW] = dbState.writes;
    expect(spaceW.args[1]).toMatchObject({
      workspaceId: "ws-1",
      name: "Roadmap",
      color: "#3B82F6",
      logoEmoji: "🚀",
      isPrivate: false,
      createdBy: "u1",
      orderIndex: 3,
    });
    expect(memberW.args[1]).toMatchObject({
      userId: "u1",
      permission: "FULL_ACCESS",
    });
    expect(listW.args[1]).toMatchObject({
      name: "List",
      orderIndex: 0,
      createdBy: "u1",
    });
    const statusRows = statusW.args[1] as Record<string, unknown>[];
    expect(statusRows).toHaveLength(4);
    expect(
      statusRows.map(
        ({ name, color, type, dashboardCategory, orderIndex, role }) => ({
          name,
          color,
          type,
          dashboardCategory,
          orderIndex,
          role,
        })
      )
    ).toEqual(DEFAULT_STATUSES);
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
    expect(res).toMatchObject({
      ok: true,
      workspaceId: "ws-1",
      listName: "List",
    });
    if ("ok" in res) {
      expect(res.projectId).toBe((spaceW.args[1] as { id: string }).id);
      expect(res.listId).toBe((listW.args[1] as { id: string }).id);
      expect(res.statuses).toHaveLength(4);
      expect(res.statuses[0]).not.toHaveProperty("listId");
    }
  });

  describe("copyStatusesFrom", () => {
    const backlog = {
      name: "Backlog",
      color: "#111111",
      type: "OPEN",
      dashboardCategory: "OPEN",
      orderIndex: 5,
      role: "backlog",
    };
    const shipped = {
      name: "Shipped",
      color: "#222222",
      type: "CLOSED",
      dashboardCategory: "COMPLETED",
      orderIndex: 9,
      role: "done",
    };

    beforeEach(() => {
      authz.memberships = { "ws-1": "OWNER" };
      authz.spaces = { "space-A": "ws-1", "space-S": "ws-1" };
    });

    it("inserts the copied statuses instead of the defaults", async () => {
      dbState.selectQueue.push(
        [{ id: "list-S1" }],
        [backlog, shipped],
        lockedWorkspace(),
        [],
        [{ value: 3 }]
      );

      const res = await createProject(web, {
        ...projectInput,
        copyStatusesFrom: "space-S",
      });

      expectWorkspaceLockedFirst(2);
      const statusW = dbState.writes.find((w) => w.table === listStatus);
      const rows = statusW?.args[1] as Record<string, unknown>[];
      expect(rows.map((r) => r.name)).toEqual(["Backlog", "Shipped"]);
      expect(rows.map((r) => r.orderIndex)).toEqual([1000, 2000]);
      expect(rows.map((r) => r.dashboardCategory)).toEqual([
        "OPEN",
        "COMPLETED",
      ]);
      expect(rows.map((r) => r.role)).toEqual(["backlog", "done"]);
      expect(res).toMatchObject({ ok: true });
      if ("ok" in res) {
        expect(res.statuses.map((s) => s.name)).toEqual(["Backlog", "Shipped"]);
      }
    });

    it("keeps the source's board order exactly, without regrouping by type", async () => {
      dbState.selectQueue.push(
        [{ id: "list-S1" }],
        [shipped, backlog],
        lockedWorkspace(),
        [],
        [{ value: 3 }]
      );

      await createProject(web, {
        ...projectInput,
        copyStatusesFrom: "space-S",
      });

      const statusW = dbState.writes.find((w) => w.table === listStatus);
      const rows = statusW?.args[1] as Record<string, unknown>[];
      // CLOSED first, then OPEN, as the source has them.
      expect(rows.map((r) => [r.name, r.type, r.orderIndex])).toEqual([
        ["Shipped", "CLOSED", 1000],
        ["Backlog", "OPEN", 2000],
      ]);
    });

    it("a bad copy source writes nothing", async () => {
      authz.spaces = { "space-A": "ws-1", "space-S": "ws-2" };
      dbState.selectQueue.push([]);

      const res = await createProject(web, {
        ...projectInput,
        copyStatusesFrom: "space-S",
      });

      expect(res).toEqual({ error: COPY_SOURCE_NOT_FOUND });
      expect(dbState.writes).toEqual([]);
      expect(db.transaction).not.toHaveBeenCalled();
      expect(refreshWorkspace).not.toHaveBeenCalled();
    });

    it.each([null, undefined, ""])("%j keeps the defaults", async (value) => {
      dbState.selectQueue.push(lockedWorkspace(), [], [{ value: 3 }]);

      const res = await createProject(web, {
        ...projectInput,
        copyStatusesFrom: value,
      });

      const statusW = dbState.writes.find((w) => w.table === listStatus);
      expect(statusW?.args[1]).toHaveLength(4);
      expect(res).toMatchObject({ ok: true });
    });
  });

  describe("statusTemplate", () => {
    const seedOf = (r: Record<string, unknown>) => ({
      name: r.name,
      color: r.color,
      type: r.type,
      dashboardCategory: r.dashboardCategory,
      orderIndex: r.orderIndex,
      role: r.role,
    });

    beforeEach(() => {
      authz.memberships = { "ws-1": "OWNER" };
    });

    it("full_workflow writes the nine seeds with roles", async () => {
      dbState.selectQueue.push(lockedWorkspace(), [], [{ value: 3 }]);

      const res = await createProject(web, {
        ...projectInput,
        statusTemplate: "full_workflow",
      });

      const statusW = dbState.writes.find((w) => w.table === listStatus);
      const rows = statusW?.args[1] as Record<string, unknown>[];
      expect(rows.map(seedOf)).toEqual(STATUS_TEMPLATES.full_workflow.seeds);
      expect(rows.map((r) => r.role)).toEqual([
        "backlog",
        "todo",
        "on_hold",
        "in_progress",
        "in_review",
        "waiting_on_owner",
        "blocked",
        "done",
        "cancelled",
      ]);
      expect(res).toMatchObject({ ok: true });
      if ("ok" in res) {
        expect(res.statuses).toHaveLength(9);
        expect(res.statuses.map((s) => s.role)).toEqual(
          rows.map((r) => r.role)
        );
      }
    });

    it("default writes four seeds with roles", async () => {
      dbState.selectQueue.push(lockedWorkspace(), [], [{ value: 3 }]);

      await createProject(web, { ...projectInput, statusTemplate: "default" });

      const statusW = dbState.writes.find((w) => w.table === listStatus);
      const rows = statusW?.args[1] as Record<string, unknown>[];
      expect(rows.map(seedOf)).toEqual(DEFAULT_STATUSES);
      expect(rows.map((r) => r.role)).toEqual([
        "todo",
        "in_progress",
        "in_review",
        "done",
      ]);
    });

    it("null keeps the default template", async () => {
      dbState.selectQueue.push(lockedWorkspace(), [], [{ value: 3 }]);

      await createProject(web, { ...projectInput, statusTemplate: null });

      const statusW = dbState.writes.find((w) => w.table === listStatus);
      expect(statusW?.args[1]).toHaveLength(4);
    });

    it("statusTemplate and copyStatusesFrom together are refused before any query", async () => {
      const res = await createProject(web, {
        ...projectInput,
        statusTemplate: "full_workflow",
        copyStatusesFrom: "space-S",
      });

      expect(res).toEqual({ error: TEMPLATE_AND_COPY_ERROR });
      expect(db.select).not.toHaveBeenCalled();
      expect(dbState.writes).toEqual([]);
      expect(db.transaction).not.toHaveBeenCalled();
    });

    it("an empty copyStatusesFrom does not clash with a template", async () => {
      dbState.selectQueue.push(lockedWorkspace(), [], [{ value: 3 }]);

      const res = await createProject(web, {
        ...projectInput,
        statusTemplate: "full_workflow",
        copyStatusesFrom: "",
      });

      expect(res).toMatchObject({ ok: true });
    });

    it("an empty template id is an unknown template, not no template", async () => {
      const res = await createProject(web, {
        ...projectInput,
        statusTemplate: "",
      } as never);

      expect(res).toEqual({ error: INVALID_TEMPLATE_ERROR });
      expect(db.select).not.toHaveBeenCalled();
      expect(dbState.writes).toEqual([]);
    });

    it("an unknown template is refused before any query", async () => {
      const res = await createProject(web, {
        ...projectInput,
        statusTemplate: "bogus",
      } as never);

      expect(res).toEqual({ error: INVALID_TEMPLATE_ERROR });
      expect(db.select).not.toHaveBeenCalled();
      expect(dbState.writes).toEqual([]);
    });
  });

  it("MCP ADMIN creates a project", async () => {
    dbState.selectQueue.push(
      [{ workspaceId: "ws-1", role: "ADMIN" }],
      lockedWorkspace(),
      [],
      [{ value: 0 }]
    );

    const res = await createProject(mcp, projectInput);

    expectWorkspaceLockedFirst(1);
    expect(res).toMatchObject({ ok: true, workspaceId: "ws-1" });
    expect(dbState.writes).toHaveLength(4);
  });
});

describe("createList", () => {
  it("refuses a read token", async () => {
    const res = await createList(mcpRead, "space-A", { name: "Backlog" });

    expect(res).toEqual({ error: READ_ONLY_ERROR });
    expect(dbState.writes).toEqual([]);
    expect(db.select).not.toHaveBeenCalled();
  });

  it("needs Full Access", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue.push([ownSpace()]);

    const res = await createList(web, "space-A", { name: "Backlog" });

    expect(res).toEqual({
      error: "You need Full Access to create lists in this space",
    });
    expect(dbState.writes).toEqual([]);
  });

  it("createList by an agent with an edit grant is refused; with full_access it succeeds", async () => {
    dbState.selectQueue.push([ownSpace()]);

    const refused = await createList(
      agentWith({ "space-A": "edit" }),
      "space-A",
      { name: "Backlog" }
    );

    expect(refused).toEqual({
      error: "You need Full Access to create lists in this space",
    });
    expect(dbState.writes).toEqual([]);

    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    const created = await createList(
      agentWith({ "space-A": "full_access" }),
      "space-A",
      { name: "Backlog" }
    );

    expect(created).toMatchObject({ ok: true, projectId: "space-A" });
    expect(dbState.writes.map((w) => [w.op, w.table])).toEqual([
      ["insert", list],
      ["insert", listStatus],
    ]);
  });

  it("createList by an agent without a grant on the project gets not found", async () => {
    dbState.selectQueue.push([ownSpace()]);

    const res = await createList(
      agentWith({ "space-other": "full_access" }),
      "space-A",
      { name: "Backlog" }
    );

    expect(res).toEqual({ error: "Project not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("MCP: a workspace ADMIN can create a list", async () => {
    authz.memberships = { "ws-1": "ADMIN" };
    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    const res = await createList(mcp, "space-A", { name: "Backlog" });

    expect(res).toMatchObject({ ok: true, projectId: "space-A" });
    expect(dbState.writes.map((w) => [w.op, w.table])).toEqual([
      ["insert", list],
      ["insert", listStatus],
    ]);
  });

  it("refuses an archived project with Project not found", async () => {
    dbState.selectQueue.push([{ ...ownSpace(), isArchived: true }]);

    const res = await createList(web, "space-A", { name: "Backlog" });

    expect(res).toEqual({ error: "Project not found" });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("an archived project still reports a missing permission first", async () => {
    authz.perms = { "ws-1/space-A": "edit" };
    dbState.selectQueue.push([{ ...ownSpace(), isArchived: true }]);

    const res = await createList(web, "space-A", { name: "Backlog" });

    expect(res).toEqual({
      error: "You need Full Access to create lists in this space",
    });
  });

  it("hides a project in another workspace", async () => {
    dbState.selectQueue.push([spaceRow()]);

    const res = await createList(web, "space-V", { name: "Backlog" });

    expect(res).toEqual({ error: "Project not found" });
    expect(dbState.writes).toEqual([]);
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("GUEST over MCP gets not found despite full access", async () => {
    authz.memberships = { "ws-1": "GUEST" };
    dbState.selectQueue.push([ownSpace()]);

    const res = await createList(mcp, "space-A", { name: "Backlog" });

    expect(res).toEqual({ error: "Project not found" });
    expect(dbState.writes).toEqual([]);
  });

  it("MCP: a token restricted to another workspace gets not found, not forbidden", async () => {
    authz.perms = { "ws-1/space-A": "view" };
    dbState.selectQueue.push([ownSpace()]);

    const res = await createList({ ...mcp, workspaceId: "ws-9" }, "space-A", {
      name: "Backlog",
    });

    expect(res).toEqual({ error: "Project not found" });
  });

  it("rejects a blank name", async () => {
    dbState.selectQueue.push([ownSpace()]);

    const res = await createList(web, "space-A", { name: "   " });

    expect(res).toEqual({ error: "List name is required" });
    expect(dbState.writes).toEqual([]);
  });

  it("the default statuses are ordered OPEN, ACTIVE, CLOSED with rising indexes", async () => {
    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    await createList(web, "space-A", { name: "Backlog" });

    const statusW = dbState.writes.find((w) => w.table === listStatus);
    const rows = statusW?.args[1] as { type: string; orderIndex: number }[];
    const rank = { OPEN: 0, ACTIVE: 1, CLOSED: 2 } as const;
    const ranks = rows.map((r) => rank[r.type as keyof typeof rank]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(rows.map((r) => r.orderIndex)).toEqual([1000, 2000, 3000, 4000]);
    expect(rows[0].type).toBe("OPEN");
    expect(rows.at(-1)?.type).toBe("CLOSED");
  });

  it("creates the list with default statuses", async () => {
    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    const res = await createList(web, "space-A", {
      name: " Backlog ",
      color: "#10B981",
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(dbState.writes.map((w) => [w.op, w.table])).toEqual([
      ["insert", list],
      ["insert", listStatus],
    ]);
    const [listW, statusW] = dbState.writes;
    expect(listW.args[1]).toMatchObject({
      spaceId: "space-A",
      name: "Backlog",
      color: "#10B981",
      description: null,
      orderIndex: 3000,
      createdBy: "u1",
    });
    expect(statusW.args[1] as unknown[]).toHaveLength(4);
    expect(refreshWorkspace).toHaveBeenCalledWith("ws-1");
    const listId = (listW.args[1] as { id: string }).id;
    expect(res).toMatchObject({
      ok: true,
      workspaceId: "ws-1",
      projectId: "space-A",
      listId,
      name: "Backlog",
    });
    if ("ok" in res) {
      expect(res.statuses).toHaveLength(4);
    }
  });
});

describe("createList statuses", () => {
  const backlog = {
    name: "Backlog",
    color: "#111111",
    type: "OPEN",
    dashboardCategory: "OPEN",
    orderIndex: 5,
    role: "backlog",
  };
  const shipped = {
    name: "Shipped",
    color: "#222222",
    type: "CLOSED",
    dashboardCategory: "COMPLETED",
    orderIndex: 9,
    role: "done",
  };
  const statusRowsOf = () => {
    const statusW = dbState.writes.find((w) => w.table === listStatus);
    return statusW?.args[1] as Record<string, unknown>[];
  };

  beforeEach(() => {
    authz.spaces = { "space-A": "ws-1", "space-S": "ws-1" };
    // The source is a project the caller can view, not edit.
    authz.perms = {
      "ws-1/space-A": "full_access",
      "ws-1/space-S": "view",
    };
  });

  it("createList applies a template", async () => {
    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    const res = await createList(web, "space-A", {
      name: "Backlog",
      statusTemplate: "full_workflow",
    });

    const rows = statusRowsOf();
    expect(rows.map((r) => r.name)).toEqual(
      STATUS_TEMPLATES.full_workflow.seeds.map((s) => s.name)
    );
    expect(rows.map((r) => r.role)).toEqual(
      STATUS_TEMPLATES.full_workflow.seeds.map((s) => s.role)
    );
    expect(res).toMatchObject({ ok: true });
    if ("ok" in res) {
      expect(res.statuses).toHaveLength(9);
      expect(res.statuses[0]).not.toHaveProperty("listId");
    }
  });

  it("createList without a template or source keeps the default statuses with roles", async () => {
    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    await createList(web, "space-A", { name: "Backlog" });

    expect(statusRowsOf().map((r) => r.role)).toEqual([
      "todo",
      "in_progress",
      "in_review",
      "done",
    ]);
  });

  it("createList copies statuses from a visible project", async () => {
    dbState.selectQueue.push(
      [ownSpace()],
      [{ maxIdx: 2000 }],
      [{ id: "list-S1" }],
      [backlog, shipped]
    );

    const res = await createList(web, "space-A", {
      name: "Backlog",
      copyStatusesFrom: "space-S",
    });

    const rows = statusRowsOf();
    expect(rows.map((r) => [r.name, r.orderIndex, r.role])).toEqual([
      ["Backlog", 1000, "backlog"],
      ["Shipped", 2000, "done"],
    ]);
    expect(res).toMatchObject({ ok: true });
    if ("ok" in res) {
      expect(res.statuses.map((s) => s.name)).toEqual(["Backlog", "Shipped"]);
    }
  });

  it("createList reads the copy source after the order index", async () => {
    dbState.selectQueue.push(
      [ownSpace()],
      [{ maxIdx: 2000 }],
      [{ id: "list-S1" }],
      [backlog, shipped]
    );

    await createList(web, "space-A", {
      name: "Backlog",
      copyStatusesFrom: "space-S",
    });

    // Context, order index, then the copy source's list and statuses.
    expect(dbState.selectLog.map((s) => s.table)).toEqual([
      expect.anything(),
      list,
      list,
      listStatus,
    ]);
  });

  it("createList refuses an invisible copy source with COPY_SOURCE_NOT_FOUND", async () => {
    // The source is in another workspace, and the caller has no access to it.
    authz.spaces = { "space-A": "ws-1", "space-S": "ws-2" };
    authz.perms = { "ws-1/space-A": "full_access" };
    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    const res = await createList(web, "space-A", {
      name: "Backlog",
      copyStatusesFrom: "space-S",
    });

    expect(res).toEqual({ error: COPY_SOURCE_NOT_FOUND });
    expect(dbState.writes).toEqual([]);
    expect(db.transaction).not.toHaveBeenCalled();
    expect(refreshWorkspace).not.toHaveBeenCalled();
  });

  it("createList refuses a project in the workspace that the caller can't open", async () => {
    authz.perms = { "ws-1/space-A": "full_access" };
    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    const res = await createList(web, "space-A", {
      name: "Backlog",
      copyStatusesFrom: "space-S",
    });

    expect(res).toEqual({ error: COPY_SOURCE_NOT_FOUND });
    expect(dbState.writes).toEqual([]);
  });

  it("createList refuses a source the agent holds no grant on", async () => {
    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    const res = await createList(
      agentWith({ "space-A": "full_access" }),
      "space-A",
      { name: "Backlog", copyStatusesFrom: "space-S" }
    );

    expect(res).toEqual({ error: COPY_SOURCE_NOT_FOUND });
    expect(dbState.writes).toEqual([]);
  });

  it("createList refuses a template together with a copy source before any query", async () => {
    const res = await createList(web, "space-A", {
      name: "Backlog",
      statusTemplate: "default",
      copyStatusesFrom: "space-S",
    });

    expect(res).toEqual({ error: TEMPLATE_AND_COPY_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("createList refuses an unknown template before any query", async () => {
    const res = await createList(web, "space-A", {
      name: "Backlog",
      statusTemplate: "bogus",
    } as never);

    expect(res).toEqual({ error: INVALID_TEMPLATE_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("createList refuses an empty template id before any query", async () => {
    const res = await createList(web, "space-A", {
      name: "Backlog",
      statusTemplate: "",
    } as never);

    expect(res).toEqual({ error: INVALID_TEMPLATE_ERROR });
    expect(db.select).not.toHaveBeenCalled();
    expect(dbState.writes).toEqual([]);
  });

  it("createList with a template makes no copy-source read", async () => {
    dbState.selectQueue.push([ownSpace()], [{ maxIdx: 2000 }]);

    await createList(web, "space-A", {
      name: "Backlog",
      statusTemplate: "default",
    });

    expect(dbState.selectLog).toHaveLength(2);
  });
});

describe("nextListOrderIndex", () => {
  it("is the highest active order index plus 1000", async () => {
    dbState.selectQueue.push([{ maxIdx: 4000 }]);

    expect(await nextListOrderIndex("space-A")).toBe(5000);
  });

  it("starts at 1000 for a project with no active list", async () => {
    dbState.selectQueue.push([{ maxIdx: null }]);

    expect(await nextListOrderIndex("space-A")).toBe(1000);
  });
});
