import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// deleteComment removes the comment's attachment files first and deletes only
// the attachment rows whose file is gone. A row kept after a failed file delete
// still points at the comment (the FK has no ON DELETE rule), so the comment
// becomes a tombstone instead of being hard-deleted.

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  selectQueue: [] as unknown[][],
  deletes: [] as { table: unknown; where: unknown }[],
  updates: [] as { table: unknown; set: unknown }[],
  order: [] as string[],
  storageDelete: vi.fn(),
  resolveCommentContext: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/storage", () => ({
  storage: { url: vi.fn(), delete: h.storageDelete },
}));
vi.mock("@/lib/activity-log", () => ({ writeActivityLog: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: vi.fn(),
}));
vi.mock("@/lib/permissions", () => ({
  canAccessSpace: vi.fn(),
  getSpacePermission: vi.fn(async () => "full_access"),
  hasPermissionLevel: vi.fn(() => true),
}));
vi.mock("@/lib/services/task-context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/task-context")>();
  return { ...actual, resolveCommentContext: h.resolveCommentContext };
});
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      const rows = h.selectQueue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      for (const m of ["from", "where", "limit"]) {
        chain[m] = () => chain;
      }
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(rows).then(resolve);
      return chain;
    }),
    delete: vi.fn((table: unknown) => ({
      where: (where: unknown) => {
        h.order.push("db-delete");
        h.deletes.push({ table, where });
        return Promise.resolve();
      },
    })),
    update: vi.fn((table: unknown) => ({
      set: (set: unknown) => ({
        where: () => {
          h.updates.push({ table, set });
          return Promise.resolve();
        },
      }),
    })),
  },
}));

import { deleteComment } from "@/app/actions/comment";
import { comment, taskAttachment } from "@/db/schema";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

const attachments = [
  { id: "a1", fileUrl: "attachments/ws/t1/a1/x.png" },
  { id: "a2", fileUrl: "attachments/ws/t1/a2/y.png" },
];

const run = () => deleteComment("ws", "sp", null, "t1", "c1");
const rowDeletes = () => h.deletes.filter((d) => d.table === taskAttachment);
const commentDeletes = () => h.deletes.filter((d) => d.table === comment);

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.deletes.length = 0;
  h.updates.length = 0;
  h.order.length = 0;
  h.getSession.mockResolvedValue({
    user: { id: "u1", name: "U", email: "u@x.io" },
  });
  h.resolveCommentContext.mockResolvedValue({
    commentId: "c1",
    taskId: "t1",
    workspaceId: "ws",
    spaceId: "sp",
    listId: "l1",
    authorId: "u1",
    isDeleted: false,
  });
  h.storageDelete.mockImplementation(async () => {
    h.order.push("storage-delete");
  });
});

describe("deleteComment attachments", () => {
  it("deletes the files first, then every attachment row, then the comment", async () => {
    // attachments, then the reply look-up (none)
    h.selectQueue.push(attachments, []);
    expect(await run()).toEqual({ ok: true });

    expect(h.order).toEqual([
      "storage-delete",
      "storage-delete",
      "db-delete",
      "db-delete",
    ]);
    expect(render(rowDeletes()[0].where).params).toEqual(
      expect.arrayContaining(["a1", "a2"])
    );
    expect(commentDeletes()).toHaveLength(1);
    expect(h.updates).toHaveLength(0);
  });

  it("keeps the row whose file delete failed and tombstones the comment", async () => {
    h.selectQueue.push(attachments, []);
    h.storageDelete.mockImplementation(async (key: string) => {
      if (key.includes("/a1/")) {
        throw new Error("storage down");
      }
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await run()).toEqual({ ok: true });

    const { params } = render(rowDeletes()[0].where);
    expect(params).toContain("a2");
    expect(params).not.toContain("a1");
    // The kept row still references the comment, so it is not hard-deleted.
    expect(commentDeletes()).toHaveLength(0);
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].set).toMatchObject({ isDeleted: true });
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("deletes no attachment row when every file delete fails", async () => {
    h.selectQueue.push(attachments, []);
    h.storageDelete.mockRejectedValue(new Error("storage down"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await run()).toEqual({ ok: true });

    expect(rowDeletes()).toHaveLength(0);
    expect(h.updates).toHaveLength(1);
    errorSpy.mockRestore();
  });

  it("counts an already-missing file as removed", async () => {
    h.selectQueue.push([attachments[0]], []);
    h.storageDelete.mockRejectedValue(
      Object.assign(new Error("nf"), { code: "NotFound" })
    );
    expect(await run()).toEqual({ ok: true });
    expect(render(rowDeletes()[0].where).params).toContain("a1");
    expect(commentDeletes()).toHaveLength(1);
  });
});
