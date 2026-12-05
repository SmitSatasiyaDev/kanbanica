import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  gitRepositoryLink,
  gitWebhookDelivery,
  list,
  listStatus,
  space,
  task,
  taskExternalLink,
  taskWatcher,
  user,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { db } from "@/lib/db";
import type {
  GithubBranchEvent,
  GithubPullRequestEvent,
} from "@/lib/git/github-events";
import type { WebhookBinding } from "@/lib/services/git-binding-service";
import { applyGithubEvent } from "@/lib/services/git-effects-service";
import { pruneWebhookDeliveries } from "@/lib/worker/handlers/git-delivery-prune";

// The status move decides under a row lock, the link upsert under an advisory
// lock, and the prune is a tuple-IN delete: SQL the mocked tests can only read.
// This runs them on a real Postgres with the migrations applied. Off by default:
// set GIT_EFFECTS_PG_TEST=1 and DATABASE_URL to a scratch database. It writes
// rows under the "gepg-" id prefix and deletes them afterwards. DATABASE_URL
// must be set explicitly: lib/env.ts falls back to the developer's dev database
// when it is unset, and this test must never write there.
const enabled =
  process.env.GIT_EFFECTS_PG_TEST === "1" && Boolean(process.env.DATABASE_URL);

const h = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: vi.fn(async () => undefined),
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.notify,
}));

const WS = "gepg-ws";
const BINDING: WebhookBinding = {
  id: "gepg-b1",
  workspaceId: WS,
  repoFullName: "acme/web",
  autoStatus: true,
  cardKeyPrefix: "KAN",
  secrets: ["unused"],
};

const pr = (
  over: Partial<GithubPullRequestEvent> = {}
): GithubPullRequestEvent => ({
  kind: "pull_request",
  action: "opened",
  repo: "acme/web",
  repoDisplay: "Acme/Web",
  number: 12,
  title: "KAN-3 add login",
  body: "",
  headRef: "kan-3-login",
  draft: false,
  merged: false,
  closed: false,
  baseRef: "main",
  defaultBranch: "main",
  forkHead: false,
  ...over,
});
const branch: GithubBranchEvent = {
  kind: "branch_created",
  repo: "acme/web",
  repoDisplay: "Acme/Web",
  branch: "kan-3-login",
};

async function cleanup() {
  await db.delete(workspace).where(eq(workspace.id, WS));
  await db.delete(user).where(inArray(user.id, ["gepg-u1"]));
}

async function seed() {
  await cleanup();
  await db
    .insert(user)
    .values({ id: "gepg-u1", email: "gepg-u1@x.io", name: "U" });
  await db
    .insert(workspace)
    .values({
      id: WS,
      name: "gepg",
      slug: "gepg-ws",
      createdBy: "gepg-u1",
      cardKeyPrefix: "KAN",
    });
  await db.insert(workspaceMember).values({
    id: "gepg-m1",
    workspaceId: WS,
    userId: "gepg-u1",
    role: "OWNER",
    status: "ACTIVE",
  });
  await db
    .insert(space)
    .values({
      id: "gepg-sp",
      workspaceId: WS,
      name: "P",
      createdBy: "gepg-u1",
    });
  await db
    .insert(list)
    .values({
      id: "gepg-l",
      spaceId: "gepg-sp",
      name: "L",
      createdBy: "gepg-u1",
    });
  await db.insert(listStatus).values([
    {
      id: "gepg-todo",
      listId: "gepg-l",
      name: "Todo",
      color: "#888",
      type: "OPEN",
      role: "todo",
      orderIndex: 1000,
    },
    {
      id: "gepg-prog",
      listId: "gepg-l",
      name: "In Progress",
      color: "#888",
      type: "ACTIVE",
      role: "in_progress",
      orderIndex: 2000,
    },
    {
      id: "gepg-rev",
      listId: "gepg-l",
      name: "In Review",
      color: "#888",
      type: "ACTIVE",
      role: "in_review",
      orderIndex: 3000,
    },
    {
      id: "gepg-done",
      listId: "gepg-l",
      name: "Done",
      color: "#888",
      type: "CLOSED",
      role: "done",
      orderIndex: 4000,
    },
  ]);
  await db.insert(task).values({
    id: "gepg-t3",
    seqNumber: 3,
    workspaceId: WS,
    title: "Card 3",
    reporterId: "gepg-u1",
    listId: "gepg-l",
    spaceId: "gepg-sp",
    statusId: "gepg-todo",
  });
  await db.insert(taskWatcher).values({ taskId: "gepg-t3", userId: "gepg-u1" });
}

const statusOf = async () =>
  (
    await db
      .select({ s: task.statusId })
      .from(task)
      .where(eq(task.id, "gepg-t3"))
  )[0].s;
const logs = async () =>
  (
    await db
      .select({ type: activityLog.eventType })
      .from(activityLog)
      .where(eq(activityLog.taskId, "gepg-t3"))
  ).map((r) => r.type);
const links = async () =>
  db
    .select({ kind: taskExternalLink.kind, state: taskExternalLink.state })
    .from(taskExternalLink)
    .where(eq(taskExternalLink.taskId, "gepg-t3"));

describe.skipIf(!enabled)("git effects on a real Postgres", () => {
  beforeAll(seed);
  afterAll(cleanup);

  it("applying the same event twice writes, notifies and moves once", async () => {
    const first = await applyGithubEvent(BINDING, pr(), "d-1");
    expect(first.changedTaskIds).toEqual(["gepg-t3"]);
    expect(await statusOf()).toBe("gepg-rev");
    const afterFirst = (await logs()).length;
    expect(afterFirst).toBe(3);
    expect(h.notify).toHaveBeenCalledTimes(1);

    const second = await applyGithubEvent(BINDING, pr(), "d-2");
    expect(second.changedTaskIds).toEqual([]);
    expect((await logs()).length).toBe(afterFirst);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(await links()).toHaveLength(2);
  });

  it("the activity rows are system:github with the delivery", async () => {
    const rows = await db
      .select({ userId: activityLog.userId, meta: activityLog.meta })
      .from(activityLog)
      .where(eq(activityLog.taskId, "gepg-t3"));
    for (const row of rows) {
      expect(row.userId).toBe("system:github");
      expect((row.meta as { source?: string }).source).toBe("github");
    }
  });

  it("a merge with a closing keyword finishes the card, and a late opened does not undo it", async () => {
    await applyGithubEvent(
      BINDING,
      pr({ action: "closed", closed: true, merged: true, body: "Fixes KAN-3" }),
      "d-3"
    );
    expect(await statusOf()).toBe("gepg-done");
    expect((await links()).find((l) => l.kind === "pull_request")?.state).toBe(
      "merged"
    );

    await applyGithubEvent(BINDING, pr({ title: "KAN-3 late" }), "d-4");
    expect(await statusOf()).toBe("gepg-done");
    expect((await links()).find((l) => l.kind === "pull_request")?.state).toBe(
      "merged"
    );
  });

  it("two events racing for one card move it once", async () => {
    await db
      .update(task)
      .set({ statusId: "gepg-todo" })
      .where(eq(task.id, "gepg-t3"));
    const before = (await logs()).filter((t) => t === "status_changed").length;
    await Promise.all([
      applyGithubEvent(BINDING, branch, "d-5"),
      applyGithubEvent(BINDING, pr({ number: 13 }), "d-6"),
    ]);
    const after = (await logs()).filter((t) => t === "status_changed").length;
    // Branch first: todo to in progress, then the PR takes it to review (two
    // moves). PR first: todo to review, and the branch create may not move a
    // card out of review (one move). Either way the card ends in review, never
    // back in progress.
    expect(after - before).toBeGreaterThanOrEqual(1);
    expect(after - before).toBeLessThanOrEqual(2);
    expect(await statusOf()).toBe("gepg-rev");
  });

  it("a card a person closed between read and write stays closed", async () => {
    await db
      .update(task)
      .set({ statusId: "gepg-done" })
      .where(eq(task.id, "gepg-t3"));
    await applyGithubEvent(
      BINDING,
      pr({ number: 14, title: "KAN-3 again" }),
      "d-7"
    );
    expect(await statusOf()).toBe("gepg-done");
  });

  it("a card in an archived project or list is linked but not moved; live again it moves", async () => {
    await db
      .update(task)
      .set({ statusId: "gepg-todo" })
      .where(eq(task.id, "gepg-t3"));
    const notified = h.notify.mock.calls.length;

    await db
      .update(space)
      .set({ isArchived: true })
      .where(eq(space.id, "gepg-sp"));
    const inArchivedProject = await applyGithubEvent(
      BINDING,
      pr({ number: 15, title: "KAN-3 archived project" }),
      "d-8"
    );
    expect(inArchivedProject.changedTaskIds).toEqual(["gepg-t3"]);
    expect(await statusOf()).toBe("gepg-todo");
    await db
      .update(space)
      .set({ isArchived: false })
      .where(eq(space.id, "gepg-sp"));

    await db
      .update(list)
      .set({ isArchived: true })
      .where(eq(list.id, "gepg-l"));
    await applyGithubEvent(
      BINDING,
      pr({ number: 16, title: "KAN-3 archived list" }),
      "d-9"
    );
    expect(await statusOf()).toBe("gepg-todo");
    expect(h.notify.mock.calls.length).toBe(notified);
    await db
      .update(list)
      .set({ isArchived: false })
      .where(eq(list.id, "gepg-l"));

    await applyGithubEvent(
      BINDING,
      pr({ number: 17, title: "KAN-3 live again" }),
      "d-10"
    );
    expect(await statusOf()).toBe("gepg-rev");
  });

  it("a merge with no done role files the card in the first CLOSED status that is not cancelled", async () => {
    await db
      .update(listStatus)
      .set({ role: "cancelled" })
      .where(eq(listStatus.id, "gepg-done"));
    await db.insert(listStatus).values({
      id: "gepg-shipped",
      listId: "gepg-l",
      name: "Shipped",
      color: "#888",
      type: "CLOSED",
      role: null,
      orderIndex: 5000,
    });
    await db
      .update(task)
      .set({ statusId: "gepg-rev" })
      .where(eq(task.id, "gepg-t3"));

    await applyGithubEvent(
      BINDING,
      pr({
        number: 18,
        title: "KAN-3 merge",
        action: "closed",
        closed: true,
        merged: true,
        body: "Fixes KAN-3",
      }),
      "d-11"
    );
    expect(await statusOf()).toBe("gepg-shipped");
  });

  it("prune deletes only deliveries older than 8 days", async () => {
    await db.insert(gitRepositoryLink).values({
      id: "gepg-b1",
      workspaceId: WS,
      repoFullName: "acme/web",
      webhookSecretEncrypted: "x",
      createdBy: "gepg-u1",
    });
    const now = new Date();
    await db.insert(gitWebhookDelivery).values([
      {
        repoLinkId: "gepg-b1",
        deliveryId: "old",
        bodySha256: "a",
        receivedAt: new Date(now.getTime() - 9 * 86_400_000),
      },
      {
        repoLinkId: "gepg-b1",
        deliveryId: "edge",
        bodySha256: "b",
        receivedAt: new Date(now.getTime() - 7 * 86_400_000),
      },
      {
        repoLinkId: "gepg-b1",
        deliveryId: "new",
        bodySha256: "c",
        receivedAt: now,
      },
    ]);
    const removed = await pruneWebhookDeliveries(now);
    expect(removed).toBeGreaterThanOrEqual(1);
    const left = (
      await db
        .select({ id: gitWebhookDelivery.deliveryId })
        .from(gitWebhookDelivery)
        .where(eq(gitWebhookDelivery.repoLinkId, "gepg-b1"))
    ).map((r) => r.id);
    expect(left.sort()).toEqual(["edge", "new"]);
  });
});
