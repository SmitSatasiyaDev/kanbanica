import { type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { channelMessageAttachment } from "@/db/schema";

const h = vi.hoisted(() => ({
  deleteAttachmentFiles: vi.fn(),
  batches: [] as { id: string; fileUrl: string }[][],
  selects: [] as {
    where: unknown;
    joins: { kind: string; on: unknown }[];
    lock: unknown[] | undefined;
  }[],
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
        joins: [] as { kind: string; on: unknown }[],
        lock: undefined as unknown[] | undefined,
      };
      h.selects.push(record);
      const chain: Record<string, unknown> = {};
      chain.from = () => chain;
      chain.orderBy = () => chain;
      chain.limit = () => chain;
      chain.leftJoin = (_table: unknown, on: unknown) => {
        record.joins.push({ kind: "leftJoin", on });
        return chain;
      };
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

import { sweepChannelAttachments } from "@/lib/channel-attachment-sweep";

const NOW = new Date("2026-12-06T12:00:00Z");
const CUTOFF = "2026-12-05T12:00:00.000Z";
const render = (clause: unknown) => new PgDialect().sqlToQuery(clause as SQL);
const row = (id: string) => ({ id, fileUrl: `channels/ws-1/${id}` });

beforeEach(() => {
  h.batches.length = 0;
  h.selects.length = 0;
  h.deletes.length = 0;
  h.order.length = 0;
  h.deleteAttachmentFiles.mockReset();
  h.deleteAttachmentFiles.mockImplementation(
    async (rows: { id: string }[]) => {
      h.order.push("delete-files");
      return rows.map((r) => r.id);
    }
  );
});

describe("sweepChannelAttachments", () => {
  it("selects unsent uploads over 24 hours old and files of deleted messages", async () => {
    h.batches.push([]);

    await sweepChannelAttachments({ now: NOW });

    const q = render(h.selects[0].where);
    expect(q.sql).toBe(
      '(("channel_message_attachment"."message_id" is null and "channel_message_attachment"."created_at" < $1) or "channel_message"."is_deleted" = $2)'
    );
    // The cutoff is now minus 24 hours (the dialect renders a Date as ISO text).
    expect(q.params).toEqual([CUTOFF, true]);
    // The message is reached through a left join, so an unsent upload (no
    // message) stays in the result.
    expect(h.selects[0].joins.map((j) => j.kind)).toEqual(["leftJoin"]);
    expect(render(h.selects[0].joins[0].on).sql).toBe(
      '"channel_message_attachment"."message_id" = "channel_message"."id"'
    );
  });

  it("locks only the attachment rows and skips rows another run holds", async () => {
    h.batches.push([]);

    await sweepChannelAttachments({ now: NOW });

    expect(h.selects[0].lock).toEqual([
      "update",
      { of: channelMessageAttachment, skipLocked: true },
    ]);
  });

  it("narrows the sweep with an extra condition when one is given", async () => {
    h.batches.push([]);

    await sweepChannelAttachments({ now: NOW, where: sql`1 = 1` });

    const q = render(h.selects[0].where);
    expect(q.sql).toContain(" and 1 = 1)");
  });

  it("does nothing when nothing is stale", async () => {
    h.batches.push([]);

    const stats = await sweepChannelAttachments({ now: NOW });

    expect(stats).toEqual({ found: 0, removed: 0, kept: 0 });
    expect(h.deleteAttachmentFiles).not.toHaveBeenCalled();
    expect(h.deletes).toEqual([]);
  });

  it("deletes the files first and removes only the rows whose file is gone", async () => {
    h.batches.push([row("a"), row("b")]);
    h.deleteAttachmentFiles.mockImplementation(async () => {
      h.order.push("delete-files");
      return ["a"];
    });

    const stats = await sweepChannelAttachments({ now: NOW });

    expect(h.order).toEqual(["delete-files", "delete-rows"]);
    expect(render(h.deletes[0]).params).toEqual(["a"]);
    expect(stats).toEqual({ found: 2, removed: 1, kept: 1 });
  });

  it("keeps every row when no file could be deleted", async () => {
    h.batches.push([row("a")]);
    h.deleteAttachmentFiles.mockResolvedValue([]);

    const stats = await sweepChannelAttachments({ now: NOW });

    expect(h.deletes).toEqual([]);
    expect(stats).toEqual({ found: 1, removed: 0, kept: 1 });
  });

  it("works through batches by id until a short batch, even when rows are kept", async () => {
    h.batches.push([row("a"), row("b")], [row("c")]);
    h.deleteAttachmentFiles.mockImplementation(
      async (rows: { id: string }[]) =>
        rows.filter((r) => r.id !== "b").map((r) => r.id)
    );

    const stats = await sweepChannelAttachments({ now: NOW, batchSize: 2 });

    expect(h.selects).toHaveLength(2);
    // The second batch starts after the last id of the first, so a kept row
    // is not selected again in this run.
    expect(render(h.selects[1].where).params).toEqual([CUTOFF, true, "b"]);
    expect(stats).toEqual({ found: 3, removed: 2, kept: 1 });
  });

  it("stops after the batch cap even when every batch is full", async () => {
    for (let i = 0; i < 5; i += 1) {
      h.batches.push([row(`a${i}`), row(`b${i}`)]);
    }

    const stats = await sweepChannelAttachments({
      now: NOW,
      batchSize: 2,
      maxBatches: 3,
    });

    expect(h.selects).toHaveLength(3);
    expect(stats.found).toBe(6);
  });

  it("caps a run at 20 batches by default", async () => {
    for (let i = 0; i < 30; i += 1) {
      h.batches.push([row(`a${i}`), row(`b${i}`)]);
    }

    await sweepChannelAttachments({ now: NOW, batchSize: 2 });

    expect(h.selects).toHaveLength(20);
  });
});
