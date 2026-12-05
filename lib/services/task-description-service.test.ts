import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

const h = vi.hoisted(() => ({
  // Rows for each select, in call order (tx selects and db selects share it).
  selectQueue: [] as unknown[][],
  wheres: [] as unknown[],
  deleteWheres: [] as unknown[],
  // Events in the order they happened.
  order: [] as string[],
  txInserts: [] as { table: unknown; values: unknown }[],
  txUpdates: [] as { table: unknown; set: unknown }[],
  topLevelWrites: [] as string[],
  txSelectCalls: 0,
  requireEdit: vi.fn(),
  resolveTaskContext: vi.fn(),
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
  storageDelete: vi.fn(),
}));

vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: h.storageDelete },
}));
vi.mock("@/lib/services/actor-access", () => ({
  actorRequireEditAccess: h.requireEdit,
}));
vi.mock("@/lib/services/task-context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-context")>();
  return { ...actual, resolveTaskContext: h.resolveTaskContext };
});

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "leftJoin", "innerJoin", "limit"]) {
    chain[m] = () => chain;
  }
  chain.where = (w: unknown) => {
    h.wheres.push(w);
    return chain;
  };
  chain.for = (mode: string) => {
    h.order.push(`for:${mode}`);
    return chain;
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

function writeChain(
  onSet?: (v: unknown) => void,
  onValues?: (v: unknown) => void
) {
  const chain: Record<string, unknown> = {};
  for (const m of ["where", "onConflictDoNothing", "onConflictDoUpdate"]) {
    chain[m] = () => chain;
  }
  chain.set = (v: unknown) => {
    onSet?.(v);
    return chain;
  };
  chain.values = (v: unknown) => {
    onValues?.(v);
    return chain;
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve([]).then(resolve);
  return chain;
}

const tx = {
  select: vi.fn(() => {
    h.txSelectCalls += 1;
    h.order.push("tx:select");
    return selectChain();
  }),
  insert: vi.fn((table: unknown) =>
    writeChain(undefined, (values) => {
      h.order.push("tx:insert");
      h.txInserts.push({ table, values });
    })
  ),
  update: vi.fn((table: unknown) =>
    writeChain((set) => {
      h.order.push("tx:update");
      h.txUpdates.push({ table, set });
    })
  ),
};

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      h.topLevelWrites.push("select");
      return selectChain();
    }),
    insert: vi.fn(() => {
      h.topLevelWrites.push("insert");
      return writeChain();
    }),
    update: vi.fn(() => {
      h.topLevelWrites.push("update");
      return writeChain();
    }),
    delete: vi.fn(() => {
      h.order.push("db:delete");
      const chain = writeChain();
      chain.where = (w: unknown) => {
        h.deleteWheres.push(w);
        return chain;
      };
      return chain;
    }),
    transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => {
      h.order.push("tx:begin");
      const result = await cb(tx);
      h.order.push("tx:commit");
      return result;
    }),
  },
}));

import { taskDescriptionSnapshot } from "@/db/schema";
import { db } from "@/lib/db";
import type { DocNode } from "@/lib/description-sections";
import {
  DESCRIPTION_TOO_LONG_ERROR,
  DESCRIPTION_UNREADABLE_ERROR,
  SECTION_HEADING_ERROR,
} from "@/lib/description-sections";
import { READ_ONLY_ERROR } from "@/lib/services/actor";
import { updateTaskDescription } from "@/lib/services/task-description-service";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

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

const text = (value: string): DocNode => ({ type: "text", text: value });
const para = (value: string): DocNode => ({
  type: "paragraph",
  content: [text(value)],
});
const heading = (level: number, value: string): DocNode => ({
  type: "heading",
  attrs: { level },
  content: [text(value)],
});
const image = (attachmentId: string): DocNode => ({
  type: "noteImage",
  attrs: { attachmentId, fileKey: `key-${attachmentId}`, alt: null },
});
const mention = (id: string): DocNode => ({
  type: "mention",
  attrs: { id, label: id },
});
const doc = (...content: DocNode[]) => ({ type: "doc", content });

const ctx = {
  taskId: "t1",
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: "l1",
  statusId: null,
  title: "Task",
  externalRef: null,
};

// Queues the row the FOR UPDATE select returns.
function stored(description: unknown, title = "Fix login") {
  h.selectQueue.push([{ description, title }]);
}

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.wheres.length = 0;
  h.deleteWheres.length = 0;
  h.order.length = 0;
  h.txInserts.length = 0;
  h.txUpdates.length = 0;
  h.topLevelWrites.length = 0;
  h.txSelectCalls = 0;
  h.requireEdit.mockResolvedValue(null);
  h.resolveTaskContext.mockResolvedValue(ctx);
  h.writeActivityLog.mockResolvedValue(undefined);
  h.storageDelete.mockImplementation(async (key: string) => {
    h.order.push(`storage:${key}`);
  });
});

describe("updateTaskDescription access", () => {
  it("read-only is refused", async () => {
    const res = await updateTaskDescription(actor({ scope: "read" }), "t1", {
      kind: "append",
      blocks: [para("x")],
    });
    expect(res).toEqual({ error: READ_ONLY_ERROR });
    expect(h.resolveTaskContext).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("view-only is refused", async () => {
    h.requireEdit.mockResolvedValue({ error: "Forbidden" });
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("x")],
    });
    expect(res).toEqual({ error: "Forbidden" });
    expect(h.requireEdit).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1" }),
      "ws-1",
      "sp-1"
    );
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("reports a task that cannot be resolved", async () => {
    h.resolveTaskContext.mockResolvedValue(null);
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("x")],
    });
    expect(res).toEqual({ error: "Task not found" });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("refuses a heading with no text before opening a transaction", async () => {
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "section",
      heading: " ## ",
      blocks: [para("x")],
      mode: "replace",
    });
    expect(res).toEqual({ error: SECTION_HEADING_ERROR });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("refuses a heading over 200 characters", async () => {
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "section",
      heading: "h".repeat(201),
      blocks: [para("x")],
      mode: "replace",
    });
    expect(res).toEqual({ error: SECTION_HEADING_ERROR });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("a task trashed after resolve is refused", async () => {
    // The locked read skips trashed rows, so a task trashed after
    // resolveTaskContext comes back empty.
    h.selectQueue.push([]);
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("x")],
    });
    expect(res).toEqual({ error: "Task not found" });
    expect(render(h.wheres[0]).sql).toContain('"deleted_at" is null');
    expect(h.txInserts).toHaveLength(0);
    expect(h.txUpdates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.createNotifications).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("reports a task row that vanished before the lock", async () => {
    h.selectQueue.push([]);
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("x")],
    });
    expect(res).toEqual({ error: "Task not found" });
    expect(h.txUpdates).toHaveLength(0);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("updateTaskDescription writes", () => {
  it("reads the task row FOR UPDATE inside one transaction and writes there", async () => {
    stored(doc(para("old")));
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("new")],
    });
    expect(res).toEqual({ ok: true, changed: true, outcome: "appended" });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    // Lock first, then snapshot, then the description write, all before commit.
    expect(h.order.slice(0, 6)).toEqual([
      "tx:begin",
      "tx:select",
      "for:update",
      "tx:insert",
      "tx:update",
      "tx:commit",
    ]);
    // Nothing is written outside the transaction.
    expect(h.topLevelWrites).toEqual([]);
    // The lock query targets this task and skips trashed ones.
    const query = render(h.wheres[0]);
    expect(query.sql).toContain('"task"."id" = $1');
    expect(query.sql).toContain('"deleted_at" is null');
    expect(query.params).toContain("t1");
  });

  it("append writes the merged doc, snapshots the old one and logs description_updated with withActorSource", async () => {
    const old = doc(para("old"));
    stored(old);
    const res = await updateTaskDescription(
      actor({
        agent: {
          id: "a1",
          name: "Bot",
          image: null,
          workspaceId: "ws-1",
          grants: {},
        },
      }),
      "t1",
      { kind: "append", blocks: [para("new")] }
    );
    expect(res).toEqual({ ok: true, changed: true, outcome: "appended" });

    expect(h.txInserts).toHaveLength(1);
    expect(h.txInserts[0].table).toBe(taskDescriptionSnapshot);
    expect(h.txInserts[0].values).toMatchObject({
      taskId: "t1",
      content: old,
      savedBy: "u1",
    });

    expect(h.txUpdates).toHaveLength(1);
    expect(h.txUpdates[0].set).toMatchObject({
      description: doc(para("old"), para("new")),
    });

    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "description_updated",
      { edit: "append", source: "mcp", agentId: "a1" }
    );
  });

  it("writes no snapshot for a task that had no description", async () => {
    stored(null);
    await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("first")],
    });
    expect(h.txInserts).toHaveLength(0);
    expect(h.txUpdates[0].set).toMatchObject({
      description: doc(para("first")),
    });
  });

  it("reads a description stored as a JSON string", async () => {
    stored(JSON.stringify(doc(para("old"))));
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("new")],
    });
    expect(res).toMatchObject({ ok: true, changed: true });
    expect(h.txUpdates[0].set).toMatchObject({
      description: doc(para("old"), para("new")),
    });
  });

  it("logs the heading and outcome of a section edit", async () => {
    stored(doc(heading(2, "Plan"), para("old")));
    const res = await updateTaskDescription(web(), "t1", {
      kind: "section",
      heading: "## plan",
      blocks: [para("new")],
      mode: "replace",
    });
    expect(res).toEqual({ ok: true, changed: true, outcome: "replaced" });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "description_updated",
      { edit: "section", heading: "Plan", outcome: "replaced" }
    );
  });

  it("logs the caller's heading, trimmed, for a created section", async () => {
    stored(doc(para("old")));
    const res = await updateTaskDescription(web(), "t1", {
      kind: "section",
      heading: "  ## Risks and   limits ",
      blocks: [para("none")],
      mode: "append",
    });
    expect(res).toEqual({ ok: true, changed: true, outcome: "created" });
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "description_updated",
      { edit: "section", heading: "Risks and limits", outcome: "created" }
    );
  });

  it("a missing section with content is created as an H2 at the end", async () => {
    stored(doc(para("old")));
    await updateTaskDescription(actor(), "t1", {
      kind: "section",
      heading: "Risks",
      blocks: [para("none")],
      mode: "replace",
    });
    expect(h.txUpdates[0].set).toMatchObject({
      description: doc(para("old"), heading(2, "Risks"), para("none")),
    });
  });

  it("refreshes the workspace", async () => {
    stored(doc(para("old")));
    await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("new")],
    });
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: "t1" }
    );
  });
});

describe("updateTaskDescription inline attachments", () => {
  const oldDoc = doc(
    heading(2, "Plan"),
    para("steps"),
    image("att-1"),
    heading(2, "Notes"),
    image("att-2")
  );

  it("a replaced section's inline image no longer linked is deleted after commit, storage first", async () => {
    stored(oldDoc);
    h.selectQueue.push([{ id: "att-1", fileUrl: "key-att-1" }]);
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "section",
      heading: "Plan",
      blocks: [para("rewritten")],
      mode: "replace",
    });
    expect(res).toMatchObject({ ok: true, changed: true });

    const commit = h.order.indexOf("tx:commit");
    const storageAt = h.order.indexOf("storage:key-att-1");
    const rowsAt = h.order.indexOf("db:delete");
    expect(commit).toBeGreaterThan(-1);
    expect(storageAt).toBeGreaterThan(commit);
    expect(rowsAt).toBeGreaterThan(storageAt);

    // Only this task's inline, comment-free rows among the dropped ids.
    const query = render(h.wheres[1]);
    expect(query.sql).toContain('"task_id" = $');
    expect(query.sql).toContain('"is_inline" = $');
    expect(query.sql).toContain('"comment_id" is null');
    expect(query.params).toEqual(expect.arrayContaining(["t1", "att-1"]));
    // The image outside the section was never a candidate.
    expect(query.params).not.toContain("att-2");
  });

  const twoImageDoc = doc(
    heading(2, "Plan"),
    image("att-1"),
    image("att-3"),
    heading(2, "Notes"),
    image("att-2")
  );
  const replacePlan = {
    kind: "section" as const,
    heading: "Plan",
    blocks: [para("rewritten")],
    mode: "replace" as const,
  };

  it("a failed storage delete keeps that row; the edit, activity row and refresh still happen", async () => {
    stored(twoImageDoc);
    h.selectQueue.push([
      { id: "att-1", fileUrl: "key-att-1" },
      { id: "att-3", fileUrl: "key-att-3" },
    ]);
    h.storageDelete.mockImplementation(async (key: string) => {
      h.order.push(`storage:${key}`);
      if (key === "key-att-1") {
        throw new Error("storage down");
      }
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await updateTaskDescription(actor(), "t1", replacePlan);

    expect(res).toMatchObject({ ok: true, changed: true });
    // Only the row whose storage object is gone is deleted.
    expect(h.deleteWheres).toHaveLength(1);
    const query = render(h.deleteWheres[0]);
    expect(query.params).toContain("att-3");
    expect(query.params).not.toContain("att-1");
    expect(errorSpy).toHaveBeenCalled();
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it("no row is deleted when every storage delete fails", async () => {
    stored(oldDoc);
    h.selectQueue.push([{ id: "att-1", fileUrl: "key-att-1" }]);
    h.storageDelete.mockRejectedValue(new Error("storage down"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await updateTaskDescription(actor(), "t1", replacePlan);

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(h.order).not.toContain("db:delete");
    errorSpy.mockRestore();
  });

  it("an already-missing storage object counts as removed, so the row goes", async () => {
    stored(oldDoc);
    h.selectQueue.push([{ id: "att-1", fileUrl: "key-att-1" }]);
    h.storageDelete.mockRejectedValue(
      Object.assign(new Error("nf"), { code: "NotFound" })
    );

    const res = await updateTaskDescription(actor(), "t1", replacePlan);

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(render(h.deleteWheres[0]).params).toContain("att-1");
  });

  it("a cleanup that throws does not skip the activity row or refresh, nor fail the committed edit", async () => {
    stored(oldDoc);
    h.selectQueue.push([{ id: "att-1", fileUrl: "key-att-1" }]);
    vi.mocked(db.delete).mockImplementationOnce(() => {
      throw new Error("db down");
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await updateTaskDescription(actor(), "t1", replacePlan);

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(errorSpy).toHaveBeenCalled();
    expect(h.writeActivityLog).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it("an image linked elsewhere in the doc is kept", async () => {
    // att-1 sits in the replaced section and also stays in "Notes".
    stored(
      doc(
        heading(2, "Plan"),
        image("att-1"),
        heading(2, "Notes"),
        image("att-1")
      )
    );
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "section",
      heading: "Plan",
      blocks: [para("rewritten")],
      mode: "replace",
    });
    expect(res).toMatchObject({ ok: true, changed: true });
    // No candidate is left, so no attachment lookup and no delete.
    expect(h.txSelectCalls).toBe(1);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.order).not.toContain("db:delete");
  });

  it("an image the new content links again is kept", async () => {
    stored(oldDoc);
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "section",
      heading: "Plan",
      blocks: [para("rewritten"), image("att-1")],
      mode: "replace",
    });
    expect(res).toMatchObject({ ok: true, changed: true });
    expect(h.txSelectCalls).toBe(1);
    expect(h.storageDelete).not.toHaveBeenCalled();
  });

  it("appends delete nothing", async () => {
    stored(oldDoc);
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("more")],
    });
    expect(res).toMatchObject({ ok: true, changed: true });
    expect(h.txSelectCalls).toBe(1);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.order).not.toContain("db:delete");
  });

  it("a section append deletes nothing either", async () => {
    stored(oldDoc);
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "section",
      heading: "Plan",
      blocks: [para("more")],
      mode: "append",
    });
    expect(res).toEqual({ ok: true, changed: true, outcome: "appended" });
    expect(h.txSelectCalls).toBe(1);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.order).not.toContain("db:delete");
  });
});

describe("updateTaskDescription refusals and no-ops", () => {
  it("an identical result writes nothing and returns changed false", async () => {
    stored(doc(heading(2, "Plan"), para("same")));
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "section",
      heading: "plan",
      blocks: [para("same")],
      mode: "replace",
    });
    expect(res).toEqual({ ok: true, changed: false, outcome: "replaced" });
    expect(h.txInserts).toHaveLength(0);
    expect(h.txUpdates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.createNotifications).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
    expect(h.storageDelete).not.toHaveBeenCalled();
  });

  it("an append of nothing leaves an empty description alone", async () => {
    stored(null);
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [],
    });
    expect(res).toEqual({ ok: true, changed: false, outcome: "appended" });
    expect(h.txUpdates).toHaveLength(0);
  });

  it("a no-op on an already oversized description is not refused", async () => {
    stored(doc(para("x".repeat(1_000_001))));
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [],
    });
    expect(res).toEqual({ ok: true, changed: false, outcome: "appended" });
    expect(h.txInserts).toHaveLength(0);
    expect(h.txUpdates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a section replace with no blocks on a missing section writes nothing", async () => {
    stored(doc(heading(2, "Intro"), para("hi")));
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "section",
      heading: "Risks",
      blocks: [],
      mode: "replace",
    });
    expect(res).toEqual({ ok: true, changed: false, outcome: "created" });
    expect(h.txInserts).toHaveLength(0);
    expect(h.txUpdates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("over 1,000,000 characters is refused before any write", async () => {
    stored(doc(para("old")));
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("x".repeat(1_000_001))],
    });
    expect(res).toEqual({ error: DESCRIPTION_TOO_LONG_ERROR });
    expect(h.txInserts).toHaveLength(0);
    expect(h.txUpdates).toHaveLength(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("an unparseable description is refused", async () => {
    stored("{not json");
    const res = await updateTaskDescription(actor(), "t1", {
      kind: "append",
      blocks: [para("x")],
    });
    expect(res).toEqual({ error: DESCRIPTION_UNREADABLE_ERROR });
    expect(h.txInserts).toHaveLength(0);
    expect(h.txUpdates).toHaveLength(0);
  });
});

describe("updateTaskDescription mentions", () => {
  it("newly mentioned users get mention_description", async () => {
    stored(doc({ type: "paragraph", content: [mention("u2")] }));
    await updateTaskDescription(web(), "t1", {
      kind: "append",
      blocks: [{ type: "paragraph", content: [mention("u2"), mention("u3")] }],
    });
    expect(h.createNotifications).toHaveBeenCalledTimes(1);
    expect(h.createNotifications).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        actorId: "u1",
        recipientIds: ["u3"],
        triggerType: "mention_description",
        entityType: "TASK",
        entityId: "t1",
        title: 'Dana mentioned you in the description of "Fix login"',
        muteCheckEntityIds: ["t1"],
      })
    );
  });

  it("sends nothing when no mention is new", async () => {
    stored(doc(para("old")));
    await updateTaskDescription(web(), "t1", {
      kind: "append",
      blocks: [para("plain")],
    });
    expect(h.createNotifications).not.toHaveBeenCalled();
  });
});
