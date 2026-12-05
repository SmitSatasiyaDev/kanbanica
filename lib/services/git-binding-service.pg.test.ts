import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

// The binding cap, the delivery claims and the secret rotation are decided by
// row locks and one-statement conflict handling, which the mocked tests can only
// read. This runs them on a real Postgres with the migrations applied. Off by
// default: set GIT_BINDING_PG_TEST=1 and DATABASE_URL to a scratch database.
// DATABASE_URL must be set explicitly: lib/env.ts falls back to the developer's
// dev database when it is unset, and this test must never write there. It writes
// rows under the "gbpg-" id prefix and deletes only those (deleting a workspace
// cascades to its bindings and delivery rows).
const enabled =
  process.env.GIT_BINDING_PG_TEST === "1" && Boolean(process.env.DATABASE_URL);

vi.mock("@/lib/services/actor-access", () => ({
  actorWorkspaceRole: vi.fn(async () => "ADMIN"),
}));
// revalidatePath needs a Next request; the realtime refresh is not under test.
vi.mock("@/lib/realtime/refresh", () => ({ refreshWorkspace: vi.fn() }));
vi.mock("@/lib/integration-settings", () => ({
  isGithubWebhooksEnabled: vi.fn(async () => true),
}));
vi.mock("@/lib/rate-limit-db", () => ({
  consumeRateLimits: vi.fn(async () => [{ ok: true, key: "k", retryAfter: 0 }]),
}));

import { gitRepositoryLink, gitWebhookDelivery, workspace } from "@/db/schema";
import { db, dbClient } from "@/lib/db";
import type { Actor } from "@/lib/services/actor";
import {
  CLAIM_LEASE_MS,
  claimDelivery,
  connectRepository,
  loadBindingForWebhook,
  regenerateWebhookSecret,
  releaseDelivery,
  removeRepository,
  setCardKeyPrefix,
  touchBindingDelivery,
} from "@/lib/services/git-binding-service";

const WS = ["gbpg-ws1", "gbpg-ws2"];

const actor: Actor = {
  userId: "gbpg-u1",
  name: "Dana",
  email: "gbpg@example.com",
  source: "web",
  scope: "write",
  workspaceId: null,
};

async function cleanup() {
  await db.delete(workspace).where(inArray(workspace.id, WS));
}

async function backdate(bindingId: string, deliveryId: string, ms: number) {
  await db
    .update(gitWebhookDelivery)
    .set({ receivedAt: new Date(Date.now() - ms) })
    .where(
      and(
        eq(gitWebhookDelivery.deliveryId, deliveryId),
        eq(gitWebhookDelivery.repoLinkId, bindingId)
      )
    );
  return bindingId;
}

async function bind(workspaceId: string, repo: string): Promise<string> {
  const result = await connectRepository(actor, workspaceId, repo);
  if (!("ok" in result)) {
    throw new Error(`connect failed: ${result.error}`);
  }
  return result.binding.id;
}

async function deliveryRow(bindingId: string, deliveryId: string) {
  const [row] = await db
    .select()
    .from(gitWebhookDelivery)
    .where(eq(gitWebhookDelivery.repoLinkId, bindingId))
    .then((rows) => rows.filter((r) => r.deliveryId === deliveryId));
  return row;
}

describe.skipIf(!enabled)("git bindings on a real Postgres", () => {
  afterAll(async () => {
    await cleanup();
    await dbClient.end();
  });

  it("25 parallel connects give 20 bindings, and one repository only once", async () => {
    await cleanup();
    await db
      .insert(workspace)
      .values(
        WS.map((id) => ({ id, name: id, slug: id, createdBy: "gbpg-u1" }))
      );

    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        connectRepository(actor, "gbpg-ws1", `acme/repo-${i}`)
      )
    );
    expect(results.filter((r) => "ok" in r)).toHaveLength(20);
    expect(
      results.filter(
        (r) =>
          "error" in r &&
          r.error === "A workspace can connect at most 20 repositories."
      )
    ).toHaveLength(5);
    const rows = await db
      .select()
      .from(gitRepositoryLink)
      .where(eq(gitRepositoryLink.workspaceId, "gbpg-ws1"));
    expect(rows).toHaveLength(20);

    const dupes = await Promise.all(
      Array.from({ length: 5 }, () =>
        connectRepository(actor, "gbpg-ws2", "Acme/Same")
      )
    );
    expect(dupes.filter((r) => "ok" in r)).toHaveLength(1);
  });

  it("claims: one winner, a repeat, a replayed body, a stale lease, a finished delivery", async () => {
    const [first] = await db
      .select()
      .from(gitRepositoryLink)
      .where(eq(gitRepositoryLink.workspaceId, "gbpg-ws1"))
      .limit(1);
    const { id } = first;
    const other = await bind("gbpg-ws2", "acme/other");

    // Parallel claims of one new delivery: exactly one wins.
    const race = await Promise.all(
      Array.from({ length: 10 }, () =>
        claimDelivery(id, "d-race", "h-race", new Date())
      )
    );
    expect(race.filter(Boolean)).toHaveLength(1);

    // A repeat of the delivery id, and the same body under a fresh delivery id.
    expect(await claimDelivery(id, "d-race", "h-race", new Date())).toBe(false);
    expect(await claimDelivery(id, "d-fresh-id", "h-race", new Date())).toBe(
      false
    );
    // The same delivery id on another binding is its own claim.
    expect(await claimDelivery(other, "d-race", "h-race", new Date())).toBe(
      true
    );

    // An unfinished claim past the 2-minute lease is taken over once.
    expect(CLAIM_LEASE_MS).toBe(120_000);
    expect(await claimDelivery(id, "d-lease", "h-lease", new Date())).toBe(
      true
    );
    await backdate(id, "d-lease", CLAIM_LEASE_MS - 30_000);
    expect(await claimDelivery(id, "d-lease", "h-lease", new Date())).toBe(
      false
    );
    await backdate(id, "d-lease", CLAIM_LEASE_MS + 5000);
    const takeovers = await Promise.all(
      Array.from({ length: 5 }, () =>
        claimDelivery(id, "d-lease", "h-lease", new Date())
      )
    );
    expect(takeovers.filter(Boolean)).toHaveLength(1);
    expect(await claimDelivery(id, "d-lease", "h-lease", new Date())).toBe(
      false
    );

    // A finished delivery is a duplicate, however old, and is never released.
    expect(await claimDelivery(id, "d-done", "h-done", new Date())).toBe(true);
    await touchBindingDelivery(id, new Date(), "d-done");
    await backdate(id, "d-done", CLAIM_LEASE_MS + 60_000);
    expect(await claimDelivery(id, "d-done", "h-done", new Date())).toBe(false);
    const doneRow = await deliveryRow(id, "d-done");
    await releaseDelivery(id, "d-done", doneRow.receivedAt);
    expect(await deliveryRow(id, "d-done")).toBeDefined();
    const [link] = await db
      .select()
      .from(gitRepositoryLink)
      .where(eq(gitRepositoryLink.id, id));
    expect(link.lastDeliveryAt).not.toBeNull();
  });

  it("releaseDelivery frees only the lease the caller holds", async () => {
    const [first] = await db
      .select()
      .from(gitRepositoryLink)
      .where(eq(gitRepositoryLink.workspaceId, "gbpg-ws1"))
      .limit(1);
    const { id } = first;

    // Request A claims, stalls past the lease, request B takes the claim over.
    const aClaimedAt = new Date(Date.now() - CLAIM_LEASE_MS - 10_000);
    expect(await claimDelivery(id, "d-slow", "h-slow", aClaimedAt)).toBe(true);
    const bClaimedAt = new Date();
    expect(await claimDelivery(id, "d-slow", "h-slow", bClaimedAt)).toBe(true);

    // A fails late: its release must not free B's lease.
    await releaseDelivery(id, "d-slow", aClaimedAt);
    expect(await deliveryRow(id, "d-slow")).toBeDefined();
    expect(await claimDelivery(id, "d-slow", "h-slow", new Date())).toBe(false);

    // B fails: its own release frees the claim, and a redelivery runs.
    await releaseDelivery(id, "d-slow", bClaimedAt);
    expect(await deliveryRow(id, "d-slow")).toBeUndefined();
    expect(await claimDelivery(id, "d-slow", "h-slow", new Date())).toBe(true);
  });

  it("two rotations at once lose no secret, and the prefix and workspace status are read", async () => {
    const [first] = await db
      .select()
      .from(gitRepositoryLink)
      .where(eq(gitRepositoryLink.workspaceId, "gbpg-ws1"))
      .limit(1);
    const { id } = first;

    const [a, b] = await Promise.all([
      regenerateWebhookSecret(actor, id),
      regenerateWebhookSecret(actor, id),
    ]);
    if (!("ok" in a) || !("ok" in b)) {
      throw new Error("rotation failed");
    }
    const loaded = await loadBindingForWebhook(id);
    if (!loaded || loaded === "unreadable") {
      throw new Error("not loaded");
    }
    expect([...loaded.secrets].sort()).toEqual([a.secret, b.secret].sort());
    expect(loaded.cardKeyPrefix).toBeNull();

    expect(await setCardKeyPrefix(actor, "gbpg-ws1", "kan")).toEqual({
      ok: true,
      prefix: "KAN",
    });
    const withPrefix = await loadBindingForWebhook(id);
    expect(
      withPrefix && withPrefix !== "unreadable" && withPrefix.cardKeyPrefix
    ).toBe("KAN");

    await db
      .update(workspace)
      .set({ status: "DELETING" })
      .where(eq(workspace.id, "gbpg-ws1"));
    expect(await loadBindingForWebhook(id)).toBeNull();
    await db
      .update(workspace)
      .set({ status: "ACTIVE" })
      .where(eq(workspace.id, "gbpg-ws1"));

    // Removing a binding takes its delivery log with it.
    await claimDelivery(id, "d-gone", "h-gone", new Date());
    const removed = await removeRepository(actor, id);
    expect("ok" in removed).toBe(true);
    const left = await db
      .select()
      .from(gitWebhookDelivery)
      .where(eq(gitWebhookDelivery.repoLinkId, id));
    expect(left).toEqual([]);
  });
});
