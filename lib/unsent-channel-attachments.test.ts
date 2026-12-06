import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  deleteAttachmentFiles: vi.fn(),
  batches: [] as { id: string; fileUrl: string }[][],
  selects: [] as { where: unknown; lock: unknown[] | undefined }[],
  deletes: [] as unknown[],
  order: [] as string[],
}));

vi.mock("@/lib/storage-cleanup", () => ({
  deleteAttachmentFiles: h.deleteAttachmentFiles,
}));
vi.mock("@/lib/db", () => {
  const makeTx = () => ({
    select: () => {
      const rows = h.batches.shift() ?? [];
      const record = {
        where: undefined as unknown,
        lock: undefined as unknown[] | undefined,
      };
      h.selects.push(record);
      const chain: Record<string, unknown> = {};
      chain.from = () => chain;
      chain.orderBy = () => chain;
      chain.limit = () => chain;
      chain.where = (clause: unknown) => {
        record.where = clause;
        return chain;
      };
      chain.for = (...args: unknown[]) => {
        record.lock = args;
        return Promise.resolve(rows);
      };
      return chain;
    },
    delete: () => ({
      where: async (clause: unknown) => {
        h.deletes.push(clause);
        h.order.push("delete-rows");
      },
    }),
  });
  return {
    db: {
      transaction: async (cb: (tx: ReturnType<typeof makeTx>) => unknown) =>
        cb(makeTx()),
    },
  };
});

import { sweepUnsentChannelAttachments } from "@/lib/unsent-channel-attachments";

const NOW = new Date("2026-12-06T12:00:00Z");
const render = (clause: unknown) => new PgDialect().sqlToQuery(clause as SQL);

beforeEach(() => {
  h.batches.length = 0;
  h.selects.length = 0;
  h.deletes.length = 0;
  h.order.length = 0;
  h.deleteAttachmentFiles.mockReset();
  h.deleteAttachmentFiles.mockImplementation(async (rows: { id: string }[]) => {
    h.order.push("delete-files");
    return rows.map((r) => r.id);
  });
});

describe("sweepUnsentChannelAttachments", () => {
  it("selects only uploads with no message that are over 24 hours old, locked", async () => {
    h.batches.push([]);

    await sweepUnsentChannelAttachments({ now: NOW });

    const q = render(h.selects[0].where);
    expect(q.sql).toContain(
      '"channel_message_attachment"."message_id" is null'
    );
    expect(q.sql).toContain('"channel_message_attachment"."created_at" <');
    // The cutoff is now minus 24 hours (the dialect renders a Date as ISO text).
    expect(q.params).toEqual(["2026-12-05T12:00:00.000Z"]);
    // Rows are locked so a send that links one waits, then finds it gone.
    expect(h.selects[0].lock).toEqual(["update", { skipLocked: true }]);
  });

  it("does nothing when no upload is stale", async () => {
    h.batches.push([]);

    const stats = await sweepUnsentChannelAttachments({ now: NOW });

    expect(stats).toEqual({ found: 0, removed: 0, kept: 0 });
    expect(h.deleteAttachmentFiles).not.toHaveBeenCalled();
    expect(h.deletes).toEqual([]);
  });

  it("deletes the files first and removes only the rows whose file is gone", async () => {
    h.batches.push([
      { id: "a", fileUrl: "channels/ws-1/a.png" },
      { id: "b", fileUrl: "channels/ws-1/b.png" },
    ]);
    h.deleteAttachmentFiles.mockImplementation(async () => {
      h.order.push("delete-files");
      return ["a"];
    });

    const stats = await sweepUnsentChannelAttachments({ now: NOW });

    expect(h.order).toEqual(["delete-files", "delete-rows"]);
    expect(render(h.deletes[0]).params).toEqual(["a"]);
    expect(stats).toEqual({ found: 2, removed: 1, kept: 1 });
  });

  it("keeps every row when no file could be deleted", async () => {
    h.batches.push([{ id: "a", fileUrl: "channels/ws-1/a.png" }]);
    h.deleteAttachmentFiles.mockResolvedValue([]);

    const stats = await sweepUnsentChannelAttachments({ now: NOW });

    expect(h.deletes).toEqual([]);
    expect(stats).toEqual({ found: 1, removed: 0, kept: 1 });
  });

  it("works through batches by id until a short batch, even when rows are kept", async () => {
    h.batches.push(
      [
        { id: "a", fileUrl: "channels/ws-1/a" },
        { id: "b", fileUrl: "channels/ws-1/b" },
      ],
      [{ id: "c", fileUrl: "channels/ws-1/c" }]
    );
    h.deleteAttachmentFiles.mockImplementation(async (rows: { id: string }[]) =>
      rows.filter((r) => r.id !== "b").map((r) => r.id)
    );

    const stats = await sweepUnsentChannelAttachments({
      now: NOW,
      batchSize: 2,
    });

    expect(h.selects).toHaveLength(2);
    // The second batch starts after the last id of the first, so a kept row
    // is not selected again in this run.
    expect(render(h.selects[1].where).params).toEqual([
      "2026-12-05T12:00:00.000Z",
      "b",
    ]);
    expect(stats).toEqual({ found: 3, removed: 2, kept: 1 });
  });
});
