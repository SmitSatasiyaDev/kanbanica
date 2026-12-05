import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/services/actor";

const h = vi.hoisted(() => ({
  and: vi.fn(),
  inArray: vi.fn(),
  selectQueue: [] as unknown[][],
  limits: [] as number[],
  inserts: [] as unknown[],
  updateSets: [] as unknown[],
  txInserts: [] as unknown[][],
  txFails: false,
  canAccess: true,
  membership: { role: "MEMBER", status: "ACTIVE" } as {
    role: string;
    status: string;
  } | null,
  resolveTaskContext: vi.fn(),
  resolveCommentContext: vi.fn(),
  deletes: [] as unknown[],
  order: [] as string[],
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
  storageDelete: vi.fn(),
  transaction: vi.fn(),
}));

// Record the conditions the service builds; the real builders still run. The
// db mock never evaluates WHERE, so scope guards are asserted on rendered SQL.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.and.mockImplementation(actual.and);
  h.inArray.mockImplementation(actual.inArray);
  return { ...actual, and: h.and, inArray: h.inArray };
});
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/storage", () => ({
  MAX_FILE_SIZE: 10 * 1024 * 1024,
  storage: {
    url: vi.fn(async (k: string) => `/f/${k}`),
    delete: h.storageDelete,
    upload: vi.fn(),
    download: vi.fn(),
  },
}));
vi.mock("@/lib/permissions", () => ({
  canAccessSpace: vi.fn(async () => h.canAccess),
  getWorkspaceMembership: vi.fn(async () => h.membership),
  requireViewAccess: vi.fn(async () => null),
}));
vi.mock("@/lib/services/task-context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-context")>();
  return {
    ...actual,
    resolveTaskContext: h.resolveTaskContext,
    resolveCommentContext: h.resolveCommentContext,
  };
});

function selectChain() {
  const rows = h.selectQueue.shift() ?? [];
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "leftJoin", "innerJoin", "where", "orderBy"]) {
    chain[m] = () => chain;
  }
  chain.limit = (n: number) => {
    h.limits.push(n);
    return Promise.resolve(rows);
  };
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve);
  return chain;
}

function writeChain(inserts: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.set = (v: unknown) => {
    h.updateSets.push(v);
    return chain;
  };
  chain.values = (v: unknown) => {
    inserts.push(v);
    return chain;
  };
  chain.where = () => chain;
  // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
  chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(undefined).then(resolve);
  return chain;
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(selectChain),
    insert: vi.fn(() => writeChain(h.inserts)),
    update: vi.fn(() => writeChain([])),
    delete: vi.fn(() => {
      h.order.push("db-delete");
      return writeChain(h.deletes);
    }),
    transaction: h.transaction,
  },
}));

import { db } from "@/lib/db";
import {
  COMMENT_EDIT_OWN_ERROR,
  COMMENT_NOT_FOUND_ERROR,
  createComment,
  editComment,
  listComments,
} from "@/lib/services/comment-service";

const dialect = new PgDialect();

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
const webUser = () => actor({ source: "web", tokenId: undefined });

const ctx = {
  taskId: "t1",
  workspaceId: "ws-1",
  spaceId: "sp-1",
  listId: "l1",
  statusId: "s",
  title: "Task",
};

const image = (n: number) => ({
  attachmentId: `att-${n}`,
  storageKey: `attachments/ws-1/t1/att-${n}/image-${n}.png`,
  fileName: `image-${n}.png`,
  mimeType: "image/png",
  size: 100 + n,
  alt: "shot",
});
const body = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "hi" }] },
    { type: "noteImage", attrs: { attachmentId: "att-1", fileKey: "k" } },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.limits.length = 0;
  h.inserts.length = 0;
  h.updateSets.length = 0;
  h.txInserts.length = 0;
  h.deletes.length = 0;
  h.order.length = 0;
  h.storageDelete.mockImplementation(async () => {
    h.order.push("storage-delete");
  });
  h.txFails = false;
  h.canAccess = true;
  h.membership = { role: "MEMBER", status: "ACTIVE" };
  h.resolveTaskContext.mockResolvedValue(ctx);
  h.transaction.mockImplementation(
    async (fn: (tx: unknown) => Promise<void>) => {
      const rows: unknown[] = [];
      h.txInserts.push(rows);
      const tx = { insert: vi.fn(() => writeChain(rows)) };
      await fn(tx);
      if (h.txFails) {
        throw new Error("boom");
      }
    }
  );
});

describe("createComment", () => {
  it("refuses a read-only token", async () => {
    expect(
      await createComment(actor({ scope: "read" }), "t1", { body })
    ).toEqual({ error: "This token is read-only." });
    expect(h.resolveTaskContext).not.toHaveBeenCalled();
    expect(h.inserts).toHaveLength(0);
  });

  it("uses the actor-aware context and says 'Task not found' without one", async () => {
    h.resolveTaskContext.mockResolvedValue(null);
    const a = actor({ workspaceId: "ws-other" });
    expect(await createComment(a, "t1", { body })).toEqual({
      error: "Task not found",
    });
    expect(h.resolveTaskContext).toHaveBeenCalledWith("t1", a);
  });

  it("refuses someone without View access", async () => {
    h.canAccess = false;
    expect(await createComment(actor(), "t1", { body })).toEqual({
      error: "Unauthorized",
    });
    expect(h.inserts).toHaveLength(0);
  });

  it("web flow: inserts the comment, then links inline images in a second write", async () => {
    const res = await createComment(webUser(), "t1", { body });

    expect(res).toMatchObject({ ok: true });
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.inserts).toHaveLength(1);
    expect(h.updateSets).toEqual([
      { commentId: (res as { commentId: string }).commentId },
    ]);
    // Web activity meta stays as it was; no source key.
    expect(h.writeActivityLog.mock.calls[0][3]).not.toHaveProperty("source");
  });

  it("with inlineImages: one transaction with the comment and pre-linked rows", async () => {
    const res = await createComment(actor(), "t1", {
      body,
      inlineImages: [image(1), image(2)],
    });

    expect(res).toMatchObject({ ok: true });
    const commentId = (res as { commentId: string }).commentId;
    expect(h.transaction).toHaveBeenCalledTimes(1);
    // Nothing is written outside the transaction, and no later link UPDATE.
    expect(h.inserts).toHaveLength(0);
    expect(h.updateSets).toHaveLength(0);

    const [commentRow, attachmentRows] = h.txInserts[0] as [
      Record<string, unknown>,
      Record<string, unknown>[],
    ];
    expect(commentRow).toMatchObject({ id: commentId, taskId: "t1", body });
    expect(attachmentRows).toHaveLength(2);
    expect(attachmentRows[0]).toMatchObject({
      id: "att-1",
      taskId: "t1",
      commentId,
      uploadedBy: "u1",
      fileUrl: "attachments/ws-1/t1/att-1/image-1.png",
      fileSize: 101,
      mimeType: "image/png",
      isInline: true,
    });
    expect(attachmentRows[1]).toMatchObject({
      id: "att-2",
      commentId,
      isInline: true,
    });

    // Activity and notifications run after commit, with source for MCP.
    expect(h.writeActivityLog).toHaveBeenCalledWith(
      "t1",
      "u1",
      "comment_added",
      {
        comment_id: commentId,
        source: "mcp",
      }
    );
    expect(h.storageDelete).not.toHaveBeenCalled();
  });

  it("with inlineImages: a GUEST is refused and the stored files are removed", async () => {
    h.membership = { role: "GUEST", status: "ACTIVE" };
    const res = await createComment(webUser(), "t1", {
      body,
      inlineImages: [image(1)],
    });

    expect(res).toEqual({ error: "Forbidden" });
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.storageDelete).toHaveBeenCalledWith(image(1).storageKey);
  });

  it("with inlineImages: a key outside this task's folder is refused", async () => {
    const res = await createComment(actor(), "t1", {
      body,
      inlineImages: [
        { ...image(1), storageKey: "attachments/ws-9/t9/a/x.png" },
      ],
    });
    expect(res).toEqual({ error: "Invalid image" });
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.storageDelete).toHaveBeenCalledTimes(1);
  });

  it("with inlineImages: a failed transaction deletes the files and posts nothing", async () => {
    h.txFails = true;
    const res = await createComment(actor(), "t1", {
      body,
      inlineImages: [image(1), image(2)],
    });

    expect(res).toEqual({ error: "Could not post the comment." });
    expect(h.storageDelete).toHaveBeenCalledTimes(2);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("refuses a parent comment from another task", async () => {
    h.selectQueue.push([]);
    expect(
      await createComment(actor(), "t1", { body, parentCommentId: "c-other" })
    ).toEqual({ error: "Parent comment not found" });
    expect(h.inserts).toHaveLength(0);
  });

  describe("as an agent", () => {
    const agentActor = () =>
      actor({
        userId: "owner1",
        name: "Dana",
        email: "dana@x.io",
        agent: {
          id: "ag1",
          name: "Release Bot",
          image: null,
          workspaceId: "ws-1",
          grants: { "sp-1": "edit" },
        },
      });

    it("an agent comment stores agentId with the owner as author", async () => {
      h.selectQueue.push([]);
      const res = await createComment(agentActor(), "t1", { body });
      expect(res).toMatchObject({ ok: true });
      expect(h.inserts[0]).toEqual(
        expect.objectContaining({ authorId: "owner1", agentId: "ag1" })
      );
    });

    it("agent comment notifications carry actorAgentId and the (agent) title", async () => {
      h.selectQueue.push([{ userId: "w1" }]);
      await createComment(agentActor(), "t1", { body });
      const call = h.createNotifications.mock.calls[0][0];
      expect(call.actorAgentId).toBe("ag1");
      expect(call.actorId).toBe("owner1");
      expect(call.title.startsWith("Release Bot (agent)")).toBe(true);
    });

    it("comment_added activity meta carries agentId for agents", async () => {
      h.selectQueue.push([]);
      const res = await createComment(agentActor(), "t1", { body });
      expect(h.writeActivityLog).toHaveBeenCalledWith(
        "t1",
        "owner1",
        "comment_added",
        {
          comment_id: (res as { commentId: string }).commentId,
          source: "mcp",
          agentId: "ag1",
        }
      );
    });

    it("a human comment stores a null agentId and no actorAgentId", async () => {
      h.selectQueue.push([{ userId: "w1" }]);
      await createComment(actor(), "t1", { body });
      expect(
        (h.inserts[0] as { agentId?: string | null }).agentId ?? null
      ).toBeNull();
      expect(h.createNotifications.mock.calls[0][0].actorAgentId).toBe(
        undefined
      );
    });
  });
});

describe("editComment", () => {
  const textDoc = (...nodes: unknown[]) => ({
    type: "doc",
    content: nodes,
  });
  const para = (text: string) => ({
    type: "paragraph",
    content: [{ type: "text", text }],
  });
  const mention = (id: string) => ({
    type: "paragraph",
    content: [{ type: "mention", attrs: { id, label: id } }],
  });
  const noteImage = (attachmentId: string) => ({
    type: "noteImage",
    attrs: { attachmentId, fileKey: `k-${attachmentId}` },
  });
  const noteFile = (attachmentId: string) => ({
    type: "noteFile",
    attrs: { attachmentId, fileKey: `k-${attachmentId}` },
  });
  const commentCtx = (over: Record<string, unknown> = {}) => ({
    ...ctx,
    commentId: "c1",
    authorId: "u1",
    agentId: null,
    parentCommentId: null,
    isDeleted: false,
    body: textDoc(para("old")),
    ...over,
  });
  const session = {
    id: "sess-1",
    name: "Claude · 3fa2",
    label: null,
    parentAgentId: null,
    hasWritten: true,
  };
  const sessionActor = () => actor({ session });

  beforeEach(() => {
    h.resolveCommentContext.mockResolvedValue(commentCtx());
  });

  it("MCP session can edit its own comment", async () => {
    h.resolveCommentContext.mockResolvedValue(
      commentCtx({ agentId: "sess-1" })
    );
    const res = await editComment(sessionActor(), "c1", textDoc(para("new")));

    expect(res).toEqual({
      ok: true,
      changed: true,
      taskId: "t1",
      workspaceId: "ws-1",
    });
    expect(h.updateSets[0]).toMatchObject({ body: textDoc(para("new")) });
    expect(h.updateSets[0]).toHaveProperty("editedAt");
    expect(h.resolveCommentContext).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ session })
    );
  });

  it("MCP session can't edit the owner's comment or a sibling session's", async () => {
    h.resolveCommentContext.mockResolvedValue(commentCtx({ agentId: null }));
    expect(
      await editComment(sessionActor(), "c1", textDoc(para("new")))
    ).toEqual({ error: COMMENT_EDIT_OWN_ERROR });

    h.resolveCommentContext.mockResolvedValue(
      commentCtx({ agentId: "sess-2" })
    );
    expect(
      await editComment(sessionActor(), "c1", textDoc(para("new")))
    ).toEqual({ error: COMMENT_EDIT_OWN_ERROR });
    expect(COMMENT_EDIT_OWN_ERROR).toBe("You can only edit your own comments");
    expect(h.updateSets).toHaveLength(0);
  });

  it("an MCP token without a session edits only the owner's human comments", async () => {
    expect(
      await editComment(actor(), "c1", textDoc(para("new")))
    ).toMatchObject({ ok: true, changed: true });
    h.updateSets.length = 0;
    h.resolveCommentContext.mockResolvedValue(
      commentCtx({ agentId: "sess-1" })
    );
    expect(await editComment(actor(), "c1", textDoc(para("new")))).toEqual({
      error: COMMENT_EDIT_OWN_ERROR,
    });
    expect(h.updateSets).toHaveLength(0);
  });

  it("web person can still edit comments their agent wrote", async () => {
    h.resolveCommentContext.mockResolvedValue(
      commentCtx({ agentId: "sess-1" })
    );
    expect(
      await editComment(webUser(), "c1", textDoc(para("new")))
    ).toMatchObject({ ok: true, changed: true });
  });

  it("web person can't edit someone else's comment", async () => {
    h.resolveCommentContext.mockResolvedValue(commentCtx({ authorId: "u9" }));
    expect(await editComment(webUser(), "c1", textDoc(para("new")))).toEqual({
      error: COMMENT_EDIT_OWN_ERROR,
    });
    expect(h.updateSets).toHaveLength(0);
  });

  it("a deleted comment reads Comment not found", async () => {
    h.resolveCommentContext.mockResolvedValue(commentCtx({ isDeleted: true }));
    expect(await editComment(webUser(), "c1", textDoc(para("new")))).toEqual({
      error: COMMENT_NOT_FOUND_ERROR,
    });
    h.resolveCommentContext.mockResolvedValue(null);
    expect(await editComment(webUser(), "c1", textDoc(para("new")))).toEqual({
      error: "Comment not found",
    });
    expect(h.updateSets).toHaveLength(0);
  });

  it("an invisible task reads Unauthorized", async () => {
    h.canAccess = false;
    expect(await editComment(webUser(), "c1", textDoc(para("new")))).toEqual({
      error: "Unauthorized",
    });
    expect(h.updateSets).toHaveLength(0);
  });

  it("read-only is refused", async () => {
    expect(
      await editComment(actor({ scope: "read" }), "c1", textDoc(para("new")))
    ).toEqual({ error: "This token is read-only." });
    expect(h.resolveCommentContext).not.toHaveBeenCalled();
    expect(h.updateSets).toHaveLength(0);
  });

  it("keepImages carries the old noteImage and noteFile nodes", async () => {
    h.resolveCommentContext.mockResolvedValue(
      commentCtx({
        body: textDoc(para("old"), noteImage("att-1"), noteFile("att-2")),
      })
    );
    const res = await editComment(webUser(), "c1", textDoc(para("new")), {
      keepImages: true,
    });

    expect(res).toMatchObject({ ok: true, changed: true });
    expect(h.updateSets[0]).toMatchObject({
      body: textDoc(para("new"), noteImage("att-1"), noteFile("att-2")),
    });
  });

  it("keepImages does not duplicate an image the new body already holds", async () => {
    h.resolveCommentContext.mockResolvedValue(
      commentCtx({ body: textDoc(para("old"), noteImage("att-1")) })
    );
    await editComment(
      webUser(),
      "c1",
      textDoc(para("new"), noteImage("att-1")),
      { keepImages: true }
    );
    expect(h.updateSets[0]).toMatchObject({
      body: textDoc(para("new"), noteImage("att-1")),
    });
  });

  it("without keepImages the new body is stored as given", async () => {
    h.resolveCommentContext.mockResolvedValue(
      commentCtx({ body: textDoc(para("old"), noteImage("att-1")) })
    );
    await editComment(webUser(), "c1", textDoc(para("new")));
    expect(h.updateSets[0]).toMatchObject({ body: textDoc(para("new")) });
  });

  it("the same body: changed false, no write", async () => {
    h.resolveCommentContext.mockResolvedValue(
      commentCtx({
        // jsonb hands keys back in another order; equality must not care.
        body: { content: [para("same")], type: "doc" },
      })
    );
    const res = await editComment(webUser(), "c1", textDoc(para("same")));

    expect(res).toEqual({
      ok: true,
      changed: false,
      taskId: "t1",
      workspaceId: "ws-1",
    });
    expect(h.updateSets).toHaveLength(0);
    expect(h.createNotifications).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("newly mentioned users get mention_comment; existing mentions don't", async () => {
    h.resolveCommentContext.mockResolvedValue(
      commentCtx({
        agentId: "sess-1",
        body: textDoc(para("old"), mention("u2")),
      })
    );
    await editComment(
      sessionActor(),
      "c1",
      textDoc(para("new"), mention("u2"), mention("u3"))
    );

    expect(h.createNotifications).toHaveBeenCalledTimes(1);
    expect(h.createNotifications.mock.calls[0][0]).toMatchObject({
      workspaceId: "ws-1",
      actorId: "u1",
      actorAgentId: "sess-1",
      recipientIds: ["u3"],
      triggerType: "mention_comment",
      entityType: "TASK",
      entityId: "t1",
      title: 'Claude · 3fa2 (agent for U) mentioned you in "Task"',
    });
  });

  it("sends no notification when no new mention was added", async () => {
    h.resolveCommentContext.mockResolvedValue(
      commentCtx({ body: textDoc(para("old"), mention("u2")) })
    );
    await editComment(webUser(), "c1", textDoc(para("new"), mention("u2")));
    expect(h.createNotifications).not.toHaveBeenCalled();
  });

  it("links new inline images to the comment", async () => {
    await editComment(
      webUser(),
      "c1",
      textDoc(para("new"), noteImage("att-9"))
    );
    expect(h.updateSets[1]).toEqual({ commentId: "c1" });
    // The link is scoped to this task, to inline rows and to unlinked ones.
    const link = h.and.mock.results
      .map((r) => dialect.sqlToQuery(r.value))
      .find((q) => q.params.includes("att-9"));
    expect(link?.sql).toContain('"task_id" = $');
    expect(link?.sql).toContain('"is_inline" = $');
    expect(link?.sql).toContain('"comment_id" is null');
    expect(link?.params).toContain("t1");
  });

  it("orphaned inline images are deleted storage first", async () => {
    h.selectQueue.push([{ id: "a1", fileUrl: "attachments/ws-1/t1/a1/x.png" }]);
    await editComment(webUser(), "c1", textDoc(para("new")));

    expect(h.storageDelete).toHaveBeenCalledWith(
      "attachments/ws-1/t1/a1/x.png"
    );
    expect(h.order).toEqual(["storage-delete", "db-delete"]);
  });

  it("a failed storage delete does not block the edit, and the row stays", async () => {
    h.selectQueue.push([{ id: "a1", fileUrl: "k1" }]);
    h.storageDelete.mockRejectedValue(new Error("gone"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await editComment(webUser(), "c1", textDoc(para("new")))
    ).toMatchObject({ ok: true, changed: true });
    expect(h.order).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("deletes only the rows whose storage delete worked", async () => {
    h.selectQueue.push([
      { id: "a1", fileUrl: "k1" },
      { id: "a2", fileUrl: "k2" },
    ]);
    h.storageDelete.mockImplementation(async (key: string) => {
      if (key === "k1") {
        throw new Error("gone");
      }
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await editComment(webUser(), "c1", textDoc(para("new")));
    // The row delete's where is a bare inArray over the ids that worked.
    expect(h.inArray).toHaveBeenCalledWith(expect.anything(), ["a2"]);
    errorSpy.mockRestore();
  });

  it("a failing row delete after the commit is logged and the edit still succeeds", async () => {
    h.selectQueue.push([{ id: "a1", fileUrl: "k1" }]);
    vi.mocked(db.delete).mockImplementationOnce(() => {
      throw new Error("db down");
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await editComment(webUser(), "c1", textDoc(para("new")))
    ).toMatchObject({ ok: true, changed: true });
    expect(errorSpy).toHaveBeenCalled();
    expect(h.refreshWorkspace).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("an already-missing storage object counts as removed", async () => {
    h.selectQueue.push([{ id: "a1", fileUrl: "k1" }]);
    h.storageDelete.mockRejectedValue(
      Object.assign(new Error("nf"), { code: "NotFound" })
    );
    await editComment(webUser(), "c1", textDoc(para("new")));
    expect(h.order).toEqual(["db-delete"]);
  });

  it("refreshes the task", async () => {
    await editComment(webUser(), "c1", textDoc(para("new")));
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: "t1" }
    );
  });
});

describe("listComments", () => {
  const row = (id: string, parentCommentId: string | null = null) => ({
    id,
    taskId: "t1",
    parentCommentId,
    authorId: "u2",
    authorName: "Two",
    authorEmail: "two@x.io",
    authorImage: null,
    body: {},
    isDeleted: false,
    isResolved: false,
    resolvedBy: null,
    resolvedAt: null,
    editedAt: null,
    createdAt: new Date(),
  });

  it("is allowed for a read-only token and nests replies", async () => {
    h.selectQueue.push([row("c1"), row("c2", "c1")], [], []);
    const res = await listComments(actor({ scope: "read" }), "t1");
    expect(res).toMatchObject({
      ok: true,
      comments: [{ id: "c1", replies: [{ id: "c2" }] }],
    });
  });

  it("with a limit, keeps a reply whose parent is outside the window", async () => {
    // Newest-first rows from SQL; the parent c1 is not in them.
    h.selectQueue.push([row("c3", "c1"), row("c2")], [], []);
    const res = await listComments(actor(), "t1", { limit: 2 });
    expect(h.limits).toEqual([2]);
    expect(res).toMatchObject({
      ok: true,
      comments: [{ id: "c2" }, { id: "c3", parentCommentId: "c1" }],
    });
  });

  it("returns no attachments for a deleted comment, even when a row is kept", async () => {
    // A deleted comment whose file delete failed keeps its attachment row (the
    // tombstone). Its file must not be listed or linked any more.
    const attachment = (id: string, commentId: string) => ({
      id,
      commentId,
      fileName: `${id}.pdf`,
      fileUrl: `attachments/ws-1/t1/${id}/${id}.pdf`,
      mimeType: "application/pdf",
      fileSize: 10,
      isInline: false,
    });
    h.selectQueue.push(
      [{ ...row("c1"), isDeleted: true }, row("c2")],
      [],
      [attachment("a1", "c1"), attachment("a2", "c2")]
    );
    const res = await listComments(actor(), "t1");
    expect(res).toMatchObject({ ok: true });
    if (!("comments" in res)) {
      throw new Error("expected comments");
    }
    expect(res.comments.map((c) => [c.id, c.attachments.map((a) => a.id)])).toEqual(
      [
        ["c1", []],
        ["c2", ["a2"]],
      ]
    );
  });

  it("refuses someone without View access and passes the actor on", async () => {
    h.canAccess = false;
    const a = actor();
    expect(await listComments(a, "t1")).toEqual({ error: "Unauthorized" });
    expect(h.resolveTaskContext).toHaveBeenCalledWith("t1", a);
  });

  it("maps a missing agent to Deleted agent", async () => {
    h.selectQueue.push(
      [{ ...row("c1"), agentId: "ag9", agentName: null, agentImage: "x.webp" }],
      [],
      []
    );
    const res = await listComments(actor(), "t1");
    expect(res).toMatchObject({
      ok: true,
      comments: [
        {
          id: "c1",
          agentId: "ag9",
          agentName: "Deleted agent",
          agentImage: null,
        },
      ],
    });
  });

  it("keeps the agent name and image of a live agent", async () => {
    h.selectQueue.push(
      [
        {
          ...row("c1"),
          agentId: "ag1",
          agentName: "Release Bot",
          agentImage: "avatars/agents/ag1/a.webp",
        },
      ],
      [],
      []
    );
    const res = await listComments(actor(), "t1");
    expect(res).toMatchObject({
      comments: [
        {
          agentId: "ag1",
          agentName: "Release Bot",
          agentImage: "avatars/agents/ag1/a.webp",
        },
      ],
    });
  });

  it("web comments have null agent fields", async () => {
    h.selectQueue.push(
      [{ ...row("c1"), agentId: null, agentName: null, agentImage: null }],
      [],
      []
    );
    const res = await listComments(actor(), "t1");
    expect(res).toMatchObject({
      comments: [
        {
          agentId: null,
          agentName: null,
          agentImage: null,
          agentKind: null,
          agentParentId: null,
          agentParentName: null,
        },
      ],
    });
  });

  it("session comments carry kind and the parent agent's name", async () => {
    h.selectQueue.push(
      [
        {
          ...row("c1"),
          agentId: "se1",
          agentName: "Release Bot · 3fa2",
          agentImage: null,
          agentKind: "session",
          agentParentId: "ag1",
          agentParentName: "Release Bot",
        },
      ],
      [],
      []
    );
    const res = await listComments(actor(), "t1");
    expect(res).toMatchObject({
      comments: [
        {
          agentId: "se1",
          agentKind: "session",
          agentParentId: "ag1",
          agentParentName: "Release Bot",
        },
      ],
    });
  });

  it("a session whose named agent was deleted keeps the parent id and a null name", async () => {
    h.selectQueue.push(
      [
        {
          ...row("c1"),
          agentId: "se1",
          agentName: "Old · 3fa2",
          agentImage: null,
          agentKind: "session",
          agentParentId: "ag9",
          agentParentName: null,
        },
      ],
      [],
      []
    );
    const res = await listComments(actor(), "t1");
    expect(res).toMatchObject({
      comments: [{ agentParentId: "ag9", agentParentName: null }],
    });
  });
});
