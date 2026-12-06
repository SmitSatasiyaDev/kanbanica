import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  storageDelete: vi.fn(),
  selectQueue: [] as unknown[][],
  // One entry per select, in call order: its where clause and its joins.
  selects: [] as { where: unknown; joins: { kind: string; on: unknown }[] }[],
  order: [] as string[],
  // The where clause of every delete, in call order.
  deletes: [] as unknown[],
  deleteFails: false,
}));

vi.mock("@/lib/storage", () => ({ storage: { delete: h.storageDelete } }));
vi.mock("@/lib/db", () => {
  const select = () => {
    const rows = h.selectQueue.shift() ?? [];
    const record = {
      where: undefined as unknown,
      joins: [] as { kind: string; on: unknown }[],
    };
    h.selects.push(record);
    const chain: Record<string, unknown> = {};
    chain.from = () => chain;
    chain.where = (clause: unknown) => {
      record.where = clause;
      return chain;
    };
    for (const kind of ["leftJoin", "innerJoin"]) {
      chain[kind] = (_table: unknown, on: unknown) => {
        record.joins.push({ kind, on });
        return chain;
      };
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  };
  const remove = () => ({
    where: async (clause: unknown) => {
      h.deletes.push(clause);
      if (h.deleteFails) {
        throw new Error("db down");
      }
    },
  });
  return { db: { select, delete: remove } };
});

import {
  deleteUnsentChannelUploads,
  deleteWorkspaceFiles,
} from "@/lib/workspace-storage";

const render = (clause: unknown) => new PgDialect().sqlToQuery(clause as SQL);

// Select positions, matching the helper: task files, channel files, agent images.
const TASK_FILES = 0;
const CHANNEL_FILES = 1;

function queue(
  taskFiles: string[] = [],
  channelFiles: string[] = [],
  images: (string | null)[] = []
) {
  h.selectQueue.push(
    taskFiles.map((fileUrl) => ({ fileUrl })),
    channelFiles.map((fileUrl) => ({ fileUrl })),
    images.map((image) => ({ image }))
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.selects.length = 0;
  h.order.length = 0;
  h.deletes.length = 0;
  h.deleteFails = false;
  h.storageDelete.mockImplementation(async (key: string) => {
    h.order.push(key);
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("deleteWorkspaceFiles", () => {
  it("deletes task files, channel files, then agent avatars, and counts them", async () => {
    queue(["attachments/a"], ["channels/ws-1/b"], ["avatars/agents/c", null]);

    const result = await deleteWorkspaceFiles("ws-1");

    expect(h.order).toEqual([
      "attachments/a",
      "channels/ws-1/b",
      "avatars/agents/c",
    ]);
    expect(result).toEqual({ total: 3, failed: 0 });
  });

  it("tries every file and counts the failures, not the missing ones", async () => {
    queue(["k1", "k2", "k3", "k4"]);
    h.storageDelete.mockImplementation(async (key: string) => {
      if (key === "k1") {
        throw new Error("down");
      }
      if (key === "k2") {
        throw Object.assign(new Error("gone"), { code: "NotFound" });
      }
      if (key === "k3") {
        // A synchronous throw must count as a failure too.
        throw new Error("sync");
      }
    });

    const result = await deleteWorkspaceFiles("ws-1");

    expect(h.storageDelete).toHaveBeenCalledTimes(4);
    expect(result).toEqual({ total: 4, failed: 2 });
  });

  it("never logs a storage key", async () => {
    queue(["attachments/secret-key"]);
    h.storageDelete.mockRejectedValue(new Error("down"));

    await deleteWorkspaceFiles("ws-1");

    const logged = JSON.stringify(
      (console.error as ReturnType<typeof vi.fn>).mock.calls
    );
    expect(logged).toContain("ws-1");
    expect(logged).not.toContain("secret-key");
  });

  it("deletes in batches of 50", async () => {
    queue(Array.from({ length: 120 }, (_, i) => `attachments/${i}`));
    let inFlight = 0;
    let peak = 0;
    h.storageDelete.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
    });

    const result = await deleteWorkspaceFiles("ws-1");

    expect(result.failed).toBe(0);
    expect(h.storageDelete).toHaveBeenCalledTimes(120);
    expect(peak).toBeLessThanOrEqual(50);
  });

  it("touches no storage for a workspace with no files", async () => {
    queue();
    expect(await deleteWorkspaceFiles("ws-1")).toEqual({ total: 0, failed: 0 });
    expect(h.storageDelete).not.toHaveBeenCalled();
  });

  describe("the file selects are scoped to the workspace", () => {
    beforeEach(async () => {
      queue();
      await deleteWorkspaceFiles("ws-1");
    });

    it("selects task files by the workspace id, trashed tasks included", () => {
      const where = render(h.selects[TASK_FILES].where);
      expect(where.params).toEqual(["ws-1"]);
      expect(where.sql).toContain('"task"."workspace_id"');
      // No soft-delete filter: files of trashed tasks must be swept too.
      expect(where.sql).not.toContain("deleted_at");
      const [join] = h.selects[TASK_FILES].joins;
      expect(join.kind).toBe("innerJoin");
      expect(render(join.on).sql).toBe(
        '"task_attachment"."task_id" = "task"."id"'
      );
    });

    it("selects channel files by channel workspace OR the key prefix (unsent uploads)", () => {
      const where = render(h.selects[CHANNEL_FILES].where);
      // One OR of the two predicates, not an AND.
      expect(where.sql).toBe(
        '("channel"."workspace_id" = $1 or "channel_message_attachment"."file_url" like $2)'
      );
      expect(where.params).toEqual(["ws-1", "channels/ws-1/%"]);
    });

    it("reaches the channel through left joins, so an unsent upload (no message) is still found", () => {
      const joins = h.selects[CHANNEL_FILES].joins;
      expect(joins.map((j) => j.kind)).toEqual(["leftJoin", "leftJoin"]);
      expect(render(joins[0].on).sql).toBe(
        '"channel_message_attachment"."message_id" = "channel_message"."id"'
      );
      expect(render(joins[1].on).sql).toBe(
        '"channel_message"."channel_id" = "channel"."id"'
      );
    });
  });
});

describe("deleteUnsentChannelUploads", () => {
  it("deletes only the unsent rows under the workspace's key prefix", async () => {
    await deleteUnsentChannelUploads("ws-1");

    expect(h.deletes).toHaveLength(1);
    const where = render(h.deletes[0]);
    // An AND of both: sent rows go with the cascade and must not be matched by
    // a broader clause, and another workspace's rows must not be matched.
    expect(where.sql).toBe(
      '("channel_message_attachment"."message_id" is null and "channel_message_attachment"."file_url" like $1)'
    );
    expect(where.params).toEqual(["channels/ws-1/%"]);
  });

  it("matches a workspace id literally, with no wildcards", async () => {
    await deleteUnsentChannelUploads("a_b%c");

    expect(render(h.deletes[0]).params).toEqual(["channels/a\\_b\\%c/%"]);
  });

  it("does not throw when the delete fails: the daily sweep removes the rows", async () => {
    h.deleteFails = true;

    await expect(deleteUnsentChannelUploads("ws-1")).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});
