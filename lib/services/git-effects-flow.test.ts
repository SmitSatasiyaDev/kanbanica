import { beforeEach, describe, expect, it, vi } from "vitest";

// A pull request event through the REAL link writer, status writer and status
// pickers, over a scripted database. It pins what the unit tests of each piece
// cannot: that the rows an event writes carry user system:github, source github
// and the delivery id, that watchers are told by "GitHub", and that applying the
// same event twice writes and notifies once.

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  insertQueue: [] as unknown[][],
  writeActivityLog: vi.fn(),
  refreshWorkspace: vi.fn(),
  createNotifications: vi.fn(),
  updates: 0,
}));

vi.mock("@/lib/activity-log", () => ({ writeActivityLog: h.writeActivityLog }));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/notifications/create-notification", () => ({
  createNotifications: h.createNotifications,
}));
vi.mock("@/lib/storage", () => ({ storage: { url: vi.fn() } }));
vi.mock("@/lib/workspace-limits", () => ({ requireTaskCapacity: vi.fn() }));
vi.mock("@/lib/space-recipients", () => ({ spaceRecipientUserIds: vi.fn() }));
vi.mock("@/lib/permissions", () => ({
  hasPermissionLevel: vi.fn(),
  getSpacePermission: vi.fn(),
  requireViewAccess: vi.fn(),
  requireEditAccess: vi.fn(),
  canAccessSpace: vi.fn(),
  getWorkspaceMembership: vi.fn(),
  getAccessibleSpaceIds: vi.fn(async () => []),
}));
vi.mock("@/lib/db", () => {
  function selectChain() {
    const rows = h.selectQueue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    for (const m of [
      "from",
      "leftJoin",
      "innerJoin",
      "where",
      "orderBy",
      "limit",
      "for",
    ]) {
      chain[m] = () => chain;
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  }
  const db = {
    select: selectChain,
    insert: () => {
      const chain: Record<string, unknown> = {};
      chain.values = () => chain;
      chain.onConflictDoNothing = () => chain;
      chain.returning = () => Promise.resolve(h.insertQueue.shift() ?? []);
      return chain;
    },
    update: () => {
      h.updates += 1;
      const chain: Record<string, unknown> = {};
      chain.set = () => chain;
      chain.where = () => chain;
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(undefined).then(resolve);
      return chain;
    },
    execute: async () => [],
    transaction: async (cb: (tx: unknown) => unknown) => cb(db),
  };
  return { db };
});

import type { GithubPullRequestEvent } from "@/lib/git/github-events";
import type { WebhookBinding } from "@/lib/services/git-binding-service";
import { applyGithubEvent } from "@/lib/services/git-effects-service";

const binding: WebhookBinding = {
  id: "b1",
  workspaceId: "ws-1",
  repoFullName: "acme/web",
  autoStatus: true,
  cardKeyPrefix: "KAN",
  secrets: ["s"],
};

const event: GithubPullRequestEvent = {
  kind: "pull_request",
  action: "opened",
  repo: "acme/web",
  repoDisplay: "Acme/Web",
  number: 12,
  title: "Add login",
  body: "",
  headRef: "kan-3-login",
  draft: false,
  merged: false,
  closed: false,
  baseRef: "main",
  defaultBranch: "main",
  forkHead: false,
};

const TODO = { id: "s-todo", name: "Todo", type: "OPEN", role: "todo" };
const REVIEW = {
  id: "s-review",
  name: "In Review",
  type: "ACTIVE",
  role: "in_review",
};

const card = (over: Record<string, unknown> = {}) => ({
  id: "t3",
  seqNumber: 3,
  listId: "l1",
  spaceId: "sp-1",
  statusId: "s-todo",
  isArchived: false,
  statusType: "OPEN",
  statusRole: "todo",
  ...over,
});

const prRow = {
  id: "e1",
  kind: "pull_request",
  url: "https://github.com/Acme/Web/pull/12",
  title: "Add login",
  state: "open",
  provider: "github",
  externalId: "acme/web#12",
  createdAt: new Date("2026-12-05T10:00:00Z"),
};
const branchRow = {
  id: "e2",
  kind: "branch",
  url: "https://github.com/Acme/Web/tree/kan-3-login",
  title: null,
  state: null,
  provider: "github",
  externalId: "acme/web:kan-3-login",
  createdAt: new Date("2026-12-05T10:00:00Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.insertQueue.length = 0;
  h.updates = 0;
});

// Select order of a first pass for one card in todo: the card; for each of the
// two links the lookup and the count; the in_review status; the task row, both
// statuses and the watchers.
function firstPass() {
  h.selectQueue.push(
    [card()],
    [],
    [{ n: 0 }],
    [],
    [{ n: 1 }],
    [{ id: "s-review" }],
    [
      {
        statusId: "s-todo",
        listId: "l1",
        isArchived: false,
        title: "Fix login",
      },
    ],
    [TODO, REVIEW],
    [{ userId: "w1" }]
  );
  h.insertQueue.push(
    [{ id: "e1", createdAt: new Date() }],
    [{ id: "e2", createdAt: new Date() }]
  );
}

describe("a pull request event through the real writers", () => {
  it("activity rows carry user system:github and source github with the delivery", async () => {
    firstPass();
    const res = await applyGithubEvent(binding, event, "d-1");

    expect(res).toEqual({ changedTaskIds: ["t3"] });
    const rows = h.writeActivityLog.mock.calls.map(
      ([taskId, userId, type, meta]) => ({ taskId, userId, type, meta })
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.taskId).toBe("t3");
      expect(row.userId).toBe("system:github");
      expect(row.meta).toMatchObject({ source: "github", delivery: "d-1" });
      // Never an agent id: the writer is not an agent.
      expect(row.meta).not.toHaveProperty("agentId");
    }
    expect(rows.map((r) => r.type)).toEqual([
      "external_link_added",
      "external_link_added",
      "status_changed",
    ]);
    expect(rows[2].meta).toMatchObject({
      from_status_name: "Todo",
      to_status_name: "In Review",
      trigger: "pull_request_opened",
      ref: "Acme/Web#12",
    });
  });

  it("watchers get GitHub moved notifications", async () => {
    firstPass();
    await applyGithubEvent(binding, event, "d-1");

    expect(h.createNotifications).toHaveBeenCalledTimes(1);
    expect(h.createNotifications).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        actorId: "system:github",
        recipientIds: ["w1"],
        triggerType: "task_status_changed",
        title: 'GitHub changed status of "Fix login" to "In Review"',
      })
    );
    // GitHub is not an agent: no agent id on the notification.
    expect(h.createNotifications.mock.calls[0][0]).not.toHaveProperty(
      "actorAgentId"
    );
  });

  it("refreshes the card once", async () => {
    firstPass();
    await applyGithubEvent(binding, event, "d-1");
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: "t3" }
    );
  });

  it("applying the same event twice writes, notifies and refreshes once", async () => {
    firstPass();
    await applyGithubEvent(binding, event, "d-1");
    expect(h.writeActivityLog).toHaveBeenCalledTimes(3);
    expect(h.createNotifications).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
    const updatesAfterFirst = h.updates;

    // The second pass reads the first pass's result: the card is in review and
    // both links exist exactly as the event would write them. Its delivery id
    // differs, as a replay of the same body under a fresh id would.
    h.selectQueue.push(
      [
        card({
          statusId: "s-review",
          statusType: "ACTIVE",
          statusRole: "in_review",
        }),
      ],
      [prRow],
      [branchRow]
    );
    const again = await applyGithubEvent(binding, event, "d-2");

    expect(again).toEqual({ changedTaskIds: [] });
    expect(h.writeActivityLog).toHaveBeenCalledTimes(3);
    expect(h.createNotifications).toHaveBeenCalledTimes(1);
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(1);
    expect(h.updates).toBe(updatesAfterFirst);
  });

  it("a late opened after a merge changes nothing: status, link state and title stay, no activity row", async () => {
    // The merge already ran: the card is done and the link says merged. The
    // late event brings an older title and an older state.
    h.selectQueue.push(
      [
        card({
          statusId: "s-done",
          statusType: "CLOSED",
          statusRole: "done",
        }),
      ],
      [{ ...prRow, state: "merged", title: "Add login (final)" }],
      [branchRow]
    );
    const res = await applyGithubEvent(
      binding,
      { ...event, title: "Add login (draft title)" },
      "d-late"
    );

    expect(res).toEqual({ changedTaskIds: [] });
    expect(h.updates).toBe(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
    expect(h.createNotifications).not.toHaveBeenCalled();
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a late opened after a merge does not move a card a person put back in todo", async () => {
    // The merge's link write landed, but the card was moved back by a person
    // and sits in todo: the stale event must not pull it to in review.
    h.selectQueue.push([card()], [{ ...prRow, state: "merged" }], [branchRow]);
    const res = await applyGithubEvent(binding, event, "d-late");

    expect(res).toEqual({ changedTaskIds: [] });
    expect(h.updates).toBe(0);
    expect(h.writeActivityLog).not.toHaveBeenCalled();
  });

  it("a card a person moved to done between the read and the write is left alone", async () => {
    h.selectQueue.push(
      [card()],
      [],
      [{ n: 0 }],
      [],
      [{ n: 1 }],
      [{ id: "s-review" }],
      // The locked row: a person closed the card since the first read.
      [
        {
          statusId: "s-done",
          listId: "l1",
          isArchived: false,
          title: "Fix login",
        },
      ],
      [{ id: "s-done", name: "Done", type: "CLOSED", role: "done" }, REVIEW]
    );
    h.insertQueue.push(
      [{ id: "e1", createdAt: new Date() }],
      [{ id: "e2", createdAt: new Date() }]
    );

    await applyGithubEvent(binding, event, "d-1");

    const types = h.writeActivityLog.mock.calls.map(([, , type]) => type);
    expect(types).not.toContain("status_changed");
    expect(h.createNotifications).not.toHaveBeenCalled();
  });
});
