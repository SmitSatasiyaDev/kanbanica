import { lt, sql } from "drizzle-orm";
import type { Job } from "pg-boss";
import { gitWebhookDelivery } from "@/db/schema";
import { db } from "@/lib/db";

// Webhook delivery ids are kept for 8 days. The receiver ignores a pull request
// whose own update time is older than 7 days, so by the time a delivery id is
// purged a replay of a pull request event is already stale. A branch `create`
// event has no event time and is not covered; its effect is idempotent.
const RETENTION_MS = 8 * 86_400_000;
const BATCH = 5000;
const MAX_BATCHES = 20;

// Deletes delivery rows received more than 8 days before `now`, 5000 at a time,
// at most 20 batches per run; a larger backlog is finished by the next run.
// Returns how many rows were removed.
export async function pruneWebhookDeliveries(
  now: Date = new Date()
): Promise<number> {
  const cutoff = new Date(now.getTime() - RETENTION_MS);
  const { repoLinkId, deliveryId, receivedAt } = gitWebhookDelivery;
  let total = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const rows = await db
      .delete(gitWebhookDelivery)
      .where(
        sql`(${repoLinkId}, ${deliveryId}) in (select ${repoLinkId}, ${deliveryId} from ${gitWebhookDelivery} where ${lt(receivedAt, cutoff)} limit ${BATCH})`
      )
      .returning({ deliveryId });
    total += rows.length;
    if (rows.length < BATCH) {
      break;
    }
  }
  return total;
}

export async function handleGitDeliveryPrune(
  _jobs: Job<Record<string, never>>[]
) {
  const removed = await pruneWebhookDeliveries();
  console.log("[git-delivery-prune] deleted", removed);
}
