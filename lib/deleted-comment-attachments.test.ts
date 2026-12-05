import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rows: [] as { id: string; fileUrl: string }[],
  wheres: [] as unknown[],
  limits: [] as number[],
  deletedWheres: [] as unknown[],
  storageDelete: vi.fn(),
}));

vi.mock("@/lib/storage", () => ({ storage: { delete: h.storageDelete } }));
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      const chain: Record<string, unknown> = {};
      for (const m of ["from", "innerJoin", "orderBy"]) {
        chain[m] = () => chain;
      }
      chain.where = (w: unknown) => {
        h.wheres.push(w);
        return chain;
      };
      chain.limit = (n: number) => {
        h.limits.push(n);
        return Promise.resolve(h.rows);
      };
      return chain;
    }),
    delete: vi.fn(() => ({
      where: (w: unknown) => {
        h.deletedWheres.push(w);
        return Promise.resolve();
      },
    })),
  },
}));

import { sweepDeletedCommentAttachments } from "@/lib/deleted-comment-attachments";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

beforeEach(() => {
  h.rows = [
    { id: "a1", fileUrl: "k1" },
    { id: "a2", fileUrl: "k2" },
  ];
  h.wheres.length = 0;
  h.limits.length = 0;
  h.deletedWheres.length = 0;
  h.storageDelete.mockReset();
  h.storageDelete.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("sweepDeletedCommentAttachments", () => {
  it("selects attachments of deleted comments on live tasks, 500 at a time by default", async () => {
    await sweepDeletedCommentAttachments();

    expect(h.limits).toEqual([500]);
    const { sql } = render(h.wheres[0]);
    expect(sql).toContain('"comment"."is_deleted" = $1');
    expect(sql).toContain('"task"."deleted_at" is null');
  });

  it("takes the batch size from the option", async () => {
    await sweepDeletedCommentAttachments({ limit: 7 });
    expect(h.limits).toEqual([7]);
  });

  it("deletes the files first, then the rows whose file is gone", async () => {
    const stats = await sweepDeletedCommentAttachments();

    expect(h.storageDelete.mock.calls.map((c) => c[0])).toEqual(["k1", "k2"]);
    expect(h.deletedWheres).toHaveLength(1);
    const { params } = render(h.deletedWheres[0]);
    expect(params).toEqual(["a1", "a2"]);
    expect(stats).toEqual({ found: 2, removed: 2, kept: 0 });
  });

  it("keeps the row whose file delete failed and deletes the other", async () => {
    h.storageDelete.mockImplementation(async (key: string) => {
      if (key === "k1") {
        throw new Error("down");
      }
    });

    const stats = await sweepDeletedCommentAttachments();

    expect(render(h.deletedWheres[0]).params).toEqual(["a2"]);
    expect(stats).toEqual({ found: 2, removed: 1, kept: 1 });
  });

  it("deletes no rows when every file delete failed", async () => {
    h.storageDelete.mockRejectedValue(new Error("down"));
    const stats = await sweepDeletedCommentAttachments();
    expect(h.deletedWheres).toHaveLength(0);
    expect(stats).toEqual({ found: 2, removed: 0, kept: 2 });
  });

  it("does nothing when there is nothing to sweep", async () => {
    h.rows = [];
    const stats = await sweepDeletedCommentAttachments();
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.deletedWheres).toHaveLength(0);
    expect(stats).toEqual({ found: 0, removed: 0, kept: 0 });
  });
});
