import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  batches: [] as number[],
  wheres: [] as unknown[],
}));

vi.mock("@/lib/db", () => ({
  db: {
    delete: vi.fn(() => ({
      where: (w: unknown) => {
        h.wheres.push(w);
        return {
          returning: async () =>
            Array.from({ length: h.batches.shift() ?? 0 }, (_, i) => ({
              deliveryId: `d${i}`,
            })),
        };
      },
    })),
  },
}));

import {
  handleGitDeliveryPrune,
  pruneWebhookDeliveries,
} from "@/lib/worker/handlers/git-delivery-prune";

const dialect = new PgDialect();
const NOW = new Date("2026-12-05T12:00:00.000Z");

beforeEach(() => {
  h.batches.length = 0;
  h.wheres.length = 0;
  vi.restoreAllMocks();
});

describe("pruneWebhookDeliveries", () => {
  it("deletes rows older than 8 days in batches", async () => {
    h.batches.push(5000, 5000, 120);
    const removed = await pruneWebhookDeliveries(NOW);
    expect(removed).toBe(10_120);
    // Two full batches mean there may be more; the short one ends the run.
    expect(h.wheres).toHaveLength(3);

    const query = dialect.sqlToQuery(h.wheres[0] as never);
    expect(query.sql).toContain('"received_at" <');
    expect(query.sql).toContain("limit");
    const cutoff = new Date(NOW.getTime() - 8 * 86_400_000).toISOString();
    expect(query.params).toContain(cutoff);
    expect(query.params).toContain(5000);
  });

  it("an empty table is one query and zero removed", async () => {
    expect(await pruneWebhookDeliveries(NOW)).toBe(0);
    expect(h.wheres).toHaveLength(1);
  });

  it("stops after 20 batches and leaves the rest to the next run", async () => {
    for (let i = 0; i < 30; i++) {
      h.batches.push(5000);
    }
    expect(await pruneWebhookDeliveries(NOW)).toBe(100_000);
    expect(h.wheres).toHaveLength(20);
  });

  it("the retention is longer than the 7-day stale window", async () => {
    const { STALE_EVENT_MS } = await import("@/lib/git/github-events");
    expect(8 * 86_400_000).toBeGreaterThan(STALE_EVENT_MS);
  });

  it("the handler runs the prune and logs one line with the count", async () => {
    h.batches.push(7);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await expect(handleGitDeliveryPrune([])).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("[git-delivery-prune] deleted", 7);
  });
});
