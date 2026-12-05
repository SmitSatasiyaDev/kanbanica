import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  wheres: [] as unknown[],
  orderBys: [] as unknown[][],
  limits: [] as number[],
  inserts: [] as unknown[],
  insertRows: [] as unknown[][],
  deleteRows: [] as unknown[][],
  perm: "edit" as "view" | "edit" | "full_access" | null,
  memberships: {} as Record<string, { role: string; status: string } | null>,
  resolveTaskContext: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  findOrCreateTagsByNames: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/tags", () => ({
  findOrCreateTagsByNames: h.findOrCreateTagsByNames,
}));

vi.mock("@/lib/permissions", () => {
  const order = { view: 0, edit: 1, full_access: 2 } as const;
  return {
    hasPermissionLevel: (p: keyof typeof order, min: keyof typeof order) =>
      order[p] >= order[min],
    requireEditAccess: vi.fn(async () =>
      h.perm === null || order[h.perm] < order.edit
        ? { error: "Forbidden" }
        : null
    ),
    getWorkspaceMembership: vi.fn(
      async (_u: string, ws: string) => h.memberships[ws] ?? null
    ),
  };
});

vi.mock("@/lib/services/task-context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-context")>();
  return { ...actual, resolveTaskContext: h.resolveTaskContext };
});

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "leftJoin", "innerJoin"]) {
    chain[m] = () => chain;
  }
  chain.where = (w: unknown) => {
    h.wheres.push(w);
    return chain;
  };
  chain.orderBy = (...o: unknown[]) => {
    h.orderBys.push(o);
    return chain;
  };
  chain.limit = (n: number) => {
    h.limits.push(n);
    return Promise.resolve(rows);
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

function writeChain(record: unknown[] | null, rows: unknown[][]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["where", "onConflictDoNothing"]) {
    chain[m] = () => chain;
  }
  chain.values = (v: unknown) => {
    record?.push(v);
    return chain;
  };
  chain.returning = () => Promise.resolve(rows.shift() ?? []);
  return chain;
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    insert: vi.fn(() => writeChain(h.inserts, h.insertRows)),
    delete: vi.fn(() => writeChain(null, h.deleteRows)),
  },
}));

import { db } from "@/lib/db";
import { encodeCursor } from "@/lib/services/cursor";
import {
  AGENT_TAG_CREATE_ERROR,
  listTags,
  resolveTagIds,
  setTaskTags,
  TAG_NAME_ERROR,
  TAGS_NOT_FOUND_ERROR,
} from "@/lib/services/tag-service";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);
const decode = (cursor: string | null) =>
  JSON.parse(Buffer.from(cursor ?? "", "base64url").toString("utf8"));

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "U",
  email: "u@x.io",
  source: "mcp",
  tokenId: "tok",
  scope: "write",
  workspaceId: null,
  ...over,
});

const ctx = (over: Record<string, unknown> = {}) => ({
  taskId: "t1",
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: "l1",
  statusId: "s1",
  title: "Task",
  externalRef: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.wheres.length = 0;
  h.orderBys.length = 0;
  h.limits.length = 0;
  h.inserts.length = 0;
  h.insertRows.length = 0;
  h.deleteRows.length = 0;
  h.perm = "edit";
  h.memberships = { "ws-1": { role: "MEMBER", status: "ACTIVE" } };
  h.resolveTaskContext.mockResolvedValue(ctx());
  h.findOrCreateTagsByNames.mockResolvedValue(new Map());
});

describe("listTags", () => {
  it("listTags pages by name with a tags cursor", async () => {
    h.selectQueue.push([
      { id: "t1", name: "Alpha", color: "#111" },
      { id: "t2", name: "beta", color: "#222" },
      { id: "t3", name: "Gamma", color: "#333" },
    ]);

    const res = await listTags(actor(), {
      workspaceId: "ws-1",
      query: "a_b",
      limit: 2,
    });

    expect(res).toMatchObject({
      ok: true,
      items: [
        { id: "t1", name: "Alpha", color: "#111" },
        { id: "t2", name: "beta", color: "#222" },
      ],
    });
    if (!("items" in res)) {
      throw new Error("expected a page");
    }
    expect(decode(res.nextCursor)).toEqual({ k: "tags", n: "beta", i: "t2" });
    expect(h.limits).toEqual([3]);
    expect(h.orderBys[0].map((o) => render(o).sql)).toEqual([
      `lower("tag"."name")`,
      `"tag"."id" asc`,
    ]);
    // The text is matched as a substring, case-insensitively, with the LIKE
    // wildcards in it escaped.
    const where = render(h.wheres[0]);
    expect(where.sql).toContain(`"tag"."name" ilike`);
    expect(where.params).toEqual(["ws-1", "%a\\_b%"]);
  });

  it("continues after a cursor with a row comparison on lower(name), id", async () => {
    h.selectQueue.push([]);

    const next = await listTags(actor(), {
      workspaceId: "ws-1",
      cursor: encodeCursor("tags", { n: "Alpha", i: "t1" }),
    });

    expect(next).toMatchObject({ ok: true, items: [], nextCursor: null });
    const where = render(h.wheres[0]);
    expect(where.sql).toContain(
      `(lower("tag"."name"), "tag"."id") > (lower($2), $3)`
    );
    expect(where.params).toEqual(["ws-1", "Alpha", "t1"]);
  });

  it("refuses a cursor of another kind", async () => {
    expect(
      await listTags(actor(), { workspaceId: "ws-1", cursor: "bogus" })
    ).toEqual({ error: "Invalid cursor" });
  });

  it("defaults to 100 and caps at 200 per page", async () => {
    h.selectQueue.push([], []);
    await listTags(actor(), { workspaceId: "ws-1" });
    await listTags(actor(), { workspaceId: "ws-1", limit: 9999 });
    expect(h.limits).toEqual([101, 201]);
  });

  it("says Workspace not found for a workspace the actor can't use", async () => {
    h.memberships = {};
    expect(await listTags(actor(), { workspaceId: "ws-1" })).toEqual({
      error: "Workspace not found",
    });
    expect(h.selectQueue).toHaveLength(0);
    expect(db.select).not.toHaveBeenCalled();
  });
});

describe("resolveTagIds", () => {
  it("matches names case-insensitively inside the workspace", async () => {
    h.selectQueue.push([{ id: "tg1", name: "Backend" }]);

    const res = await resolveTagIds(actor(), "ws-1", ["  backend "], {
      createMissing: false,
    });

    expect(res).toEqual({ ok: true, ids: ["tg1"] });
    const where = render(h.wheres[0]);
    expect(where.sql).toContain(`lower("tag"."name") in ($2)`);
    expect(where.params).toEqual(["ws-1", "backend"]);
  });

  it("a 51-character name is refused", async () => {
    const res = await resolveTagIds(actor(), "ws-1", ["x".repeat(51)], {
      createMissing: true,
    });
    expect(res).toEqual({ error: TAG_NAME_ERROR });
    expect(TAG_NAME_ERROR).toBe("Tag names are 1 to 50 characters.");
    expect(db.select).not.toHaveBeenCalled();
  });

  it("accepts a 50-character name and refuses an empty one", async () => {
    h.selectQueue.push([{ id: "tg1", name: "x".repeat(50) }]);
    expect(
      await resolveTagIds(actor(), "ws-1", ["x".repeat(50)], {
        createMissing: false,
      })
    ).toEqual({ ok: true, ids: ["tg1"] });
    expect(
      await resolveTagIds(actor(), "ws-1", ["   "], { createMissing: false })
    ).toEqual({ error: TAG_NAME_ERROR });
  });

  it("returns each id once for names that differ only in case", async () => {
    h.selectQueue.push([{ id: "tg1", name: "Backend" }]);
    expect(
      await resolveTagIds(actor(), "ws-1", ["backend", "BACKEND"], {
        createMissing: false,
      })
    ).toEqual({ ok: true, ids: ["tg1"] });
  });

  it("with Bug and bug both present, the exact-case name wins", async () => {
    // Oldest first, as the query orders them.
    h.selectQueue.push(
      [
        { id: "t-old", name: "Bug" },
        { id: "t-new", name: "bug" },
      ],
      [
        { id: "t-old", name: "Bug" },
        { id: "t-new", name: "bug" },
      ]
    );

    expect(
      await resolveTagIds(actor(), "ws-1", ["bug"], { createMissing: false })
    ).toEqual({ ok: true, ids: ["t-new"] });
    expect(
      await resolveTagIds(actor(), "ws-1", ["Bug"], { createMissing: false })
    ).toEqual({ ok: true, ids: ["t-old"] });
  });

  it("with Bug and bug both present, any other spelling takes the oldest", async () => {
    h.selectQueue.push([
      { id: "t-old", name: "Bug" },
      { id: "t-new", name: "bug" },
    ]);

    expect(
      await resolveTagIds(actor(), "ws-1", ["BUG"], { createMissing: false })
    ).toEqual({ ok: true, ids: ["t-old"] });
    expect(h.orderBys[0].map((o) => render(o).sql)).toEqual([
      `"tag"."created_at" asc`,
      `"tag"."id" asc`,
    ]);
  });

  it("makes no query for an empty list", async () => {
    expect(
      await resolveTagIds(actor(), "ws-1", [], { createMissing: false })
    ).toEqual({ ok: true, ids: [] });
    expect(db.select).not.toHaveBeenCalled();
  });
});

describe("setTaskTags", () => {
  it("setTaskTags adds and removes by name case-insensitively and logs each change", async () => {
    h.selectQueue.push(
      [{ id: "tg1", name: "backend" }], // add: "BACKEND"
      [{ id: "tg2", name: "old" }], // remove: "Old"
      [
        { id: "tg1", name: "backend", color: "#111" },
        { id: "tg3", name: "keep", color: "#333" },
      ] // the task's tags after the change
    );
    h.insertRows.push([{ tagId: "tg1" }]);
    h.deleteRows.push([{ tagId: "tg2" }]);

    const res = await setTaskTags(actor(), "t1", {
      add: ["BACKEND"],
      remove: ["Old"],
    });

    expect(res).toEqual({
      ok: true,
      changed: true,
      tags: [
        { id: "tg1", name: "backend", color: "#111" },
        { id: "tg3", name: "keep", color: "#333" },
      ],
    });
    expect(h.inserts).toEqual([[{ taskId: "t1", tagId: "tg1" }]]);
    expect(h.writeActivityLog.mock.calls).toEqual([
      ["t1", "u1", "tag_added", { tagName: "backend", source: "mcp" }],
      ["t1", "u1", "tag_removed", { tagName: "old", source: "mcp" }],
    ]);
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: "t1" }
    );
    // Names are matched in lower case, inside the task's own workspace.
    expect(render(h.wheres[0]).params).toEqual(["ws-1", "backend"]);
    expect(render(h.wheres[1]).params).toEqual(["ws-1", "old"]);
  });

  it("logs a web actor's change without a source", async () => {
    h.selectQueue.push([{ id: "tg1", name: "backend" }], []);
    h.insertRows.push([{ tagId: "tg1" }]);

    await setTaskTags(actor({ source: "web", tokenId: undefined }), "t1", {
      add: ["backend"],
    });

    expect(h.writeActivityLog).toHaveBeenCalledWith("t1", "u1", "tag_added", {
      tagName: "backend",
    });
  });

  it("unknown names without createMissing are refused", async () => {
    h.selectQueue.push([]);

    const res = await setTaskTags(actor(), "t1", { add: ["nope"] });

    expect(res).toEqual({ error: TAGS_NOT_FOUND_ERROR });
    expect(TAGS_NOT_FOUND_ERROR).toBe(
      "One or more tags don't exist. Use list_tags, or pass createMissing: true."
    );
    expect(h.inserts).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("an unknown name to remove is ignored", async () => {
    h.selectQueue.push([], [{ id: "tg3", name: "keep", color: "#333" }]);

    const res = await setTaskTags(actor(), "t1", { remove: ["ghost"] });

    expect(res).toEqual({
      ok: true,
      changed: false,
      tags: [{ id: "tg3", name: "keep", color: "#333" }],
    });
    expect(db.delete).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a named agent can't create tags", async () => {
    h.selectQueue.push([]);
    const agent = actor({
      agent: {
        id: "ag1",
        name: "Bot",
        image: null,
        workspaceId: "ws-1",
        grants: { "sp-1": "edit" },
      },
    });

    const res = await setTaskTags(agent, "t1", {
      add: ["fresh"],
      createMissing: true,
    });

    expect(res).toEqual({ error: AGENT_TAG_CREATE_ERROR });
    expect(AGENT_TAG_CREATE_ERROR).toBe(
      "Agents can't create tags. Use list_tags to find existing ones."
    );
    expect(h.findOrCreateTagsByNames).not.toHaveBeenCalled();
    expect(h.inserts).toHaveLength(0);
  });

  it("a named agent may attach a tag that exists", async () => {
    h.selectQueue.push([{ id: "tg1", name: "backend" }], []);
    h.insertRows.push([{ tagId: "tg1" }]);
    const agent = actor({
      agent: {
        id: "ag1",
        name: "Bot",
        image: null,
        workspaceId: "ws-1",
        grants: { "sp-1": "edit" },
      },
    });

    const res = await setTaskTags(agent, "t1", {
      add: ["backend"],
      createMissing: true,
    });

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(h.findOrCreateTagsByNames).not.toHaveBeenCalled();
  });

  it("a personal-token session can create tags", async () => {
    h.selectQueue.push([], []);
    h.findOrCreateTagsByNames.mockResolvedValue(new Map([["fresh", "tg9"]]));
    h.insertRows.push([{ tagId: "tg9" }]);
    const session = actor({
      session: {
        id: "se1",
        name: "Session",
        label: null,
        parentAgentId: null,
        hasWritten: false,
      },
    });

    const res = await setTaskTags(session, "t1", {
      add: ["Fresh"],
      createMissing: true,
    });

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(h.findOrCreateTagsByNames).toHaveBeenCalledWith("ws-1", ["Fresh"]);
    expect(h.inserts).toEqual([[{ taskId: "t1", tagId: "tg9" }]]);
    // The session's id travels with the activity row.
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "tag_added",
      expect.objectContaining({ tagName: "Fresh", agentId: "se1" })
    );
  });

  it("read-only tokens are refused", async () => {
    const res = await setTaskTags(actor({ scope: "read" }), "t1", {
      add: ["a"],
    });
    expect(res).toEqual({ error: "This token is read-only." });
    expect(h.resolveTaskContext).not.toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
  });

  it("says Task not found when the task can't be resolved", async () => {
    h.resolveTaskContext.mockResolvedValue(null);
    expect(await setTaskTags(actor(), "t1", { add: ["a"] })).toEqual({
      error: "Task not found",
    });
    expect(h.resolveTaskContext).toHaveBeenCalledWith("t1", expect.anything());
  });

  it("needs Edit access to the task's project", async () => {
    h.perm = "view";
    expect(await setTaskTags(actor(), "t1", { add: ["a"] })).toEqual({
      error: "Forbidden",
    });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("adding a tag the task has changes nothing", async () => {
    h.selectQueue.push(
      [{ id: "tg1", name: "backend" }],
      [{ id: "tg1", name: "backend", color: "#111" }]
    );
    h.insertRows.push([]); // onConflictDoNothing: no row came back

    const res = await setTaskTags(actor(), "t1", { add: ["backend"] });

    expect(res).toEqual({
      ok: true,
      changed: false,
      tags: [{ id: "tg1", name: "backend", color: "#111" }],
    });
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a bad name to remove is refused before any tag is created", async () => {
    const session = actor({
      session: {
        id: "se1",
        name: "Session",
        label: null,
        parentAgentId: null,
        hasWritten: false,
      },
    });

    const res = await setTaskTags(session, "t1", {
      add: ["Fresh"],
      remove: ["x".repeat(51)],
      createMissing: true,
    });

    expect(res).toEqual({ error: TAG_NAME_ERROR });
    expect(h.findOrCreateTagsByNames).not.toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
    expect(h.inserts).toHaveLength(0);
  });

  it("returns the task's tags ordered by name, then id", async () => {
    h.selectQueue.push([]);

    await setTaskTags(actor(), "t1", {});

    expect(h.orderBys[0].map((o) => render(o).sql)).toEqual([
      `"tag"."name" asc`,
      `"tag"."id" asc`,
    ]);
  });

  it("a 51-character name is refused before anything is written", async () => {
    const res = await setTaskTags(actor(), "t1", { add: ["x".repeat(51)] });
    expect(res).toEqual({ error: TAG_NAME_ERROR });
    expect(h.inserts).toHaveLength(0);
  });
});
