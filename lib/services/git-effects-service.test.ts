import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// What a verified GitHub event does to cards. The task lookup is a fake select
// queue; the two services that write (the link upsert and the status change)
// and the status pickers are mocked, so these tests pin WHICH cards are read,
// what is asked of each service and what is refreshed. The services themselves
// are covered in task-link-service.test.ts and task-service-system.test.ts, and
// git-effects-flow.test.ts runs all three together.

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  wheres: [] as unknown[],
  orderBys: [] as unknown[][],
  upsertExternalLinkRow: vi.fn(),
  applySystemStatusChange: vi.fn(),
  statusIdByRole: vi.fn(),
  doneStatus: vi.fn(),
  refreshWorkspace: vi.fn(),
}));

vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
vi.mock("@/lib/services/task-link-service", () => ({
  upsertExternalLinkRow: h.upsertExternalLinkRow,
}));
vi.mock("@/lib/services/task-service", () => ({
  applySystemStatusChange: h.applySystemStatusChange,
}));
vi.mock("@/lib/status-landing", () => ({
  statusIdByRole: h.statusIdByRole,
  doneStatus: h.doneStatus,
}));
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      const rows = h.selectQueue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      for (const m of ["from", "leftJoin", "innerJoin", "limit"]) {
        chain[m] = () => chain;
      }
      chain.where = (w: unknown) => {
        h.wheres.push(w);
        return chain;
      };
      chain.orderBy = (...o: unknown[]) => {
        h.orderBys.push(o);
        return chain;
      };
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(rows).then(resolve);
      return chain;
    }),
  },
}));

import type {
  GithubBranchEvent,
  GithubPullRequestEvent,
} from "@/lib/git/github-events";
import type { WebhookBinding } from "@/lib/services/git-binding-service";
import {
  applyGithubEvent,
  canFinishFrom,
  canReviewFrom,
  canStartFrom,
} from "@/lib/services/git-effects-service";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

const binding = (over: Partial<WebhookBinding> = {}): WebhookBinding => ({
  id: "b1",
  workspaceId: "ws-1",
  repoFullName: "acme/web",
  autoStatus: true,
  cardKeyPrefix: "KAN",
  secrets: ["s"],
  ...over,
});

const pr = (
  over: Partial<GithubPullRequestEvent> = {}
): GithubPullRequestEvent => ({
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
  ...over,
});

const branch = (over: Partial<GithubBranchEvent> = {}): GithubBranchEvent => ({
  kind: "branch_created",
  repo: "acme/web",
  repoDisplay: "Acme/Web",
  branch: "kan-3-login",
  ...over,
});

// One row of the task lookup.
const card = (over: Record<string, unknown> = {}) => ({
  id: "t3",
  seqNumber: 3,
  listId: "l1",
  spaceId: "sp-1",
  statusId: "s-todo",
  isArchived: false,
  listArchived: false,
  spaceArchived: false,
  statusType: "OPEN",
  statusRole: "todo",
  ...over,
});

const linkCalls = () => h.upsertExternalLinkRow.mock.calls;
const moveCalls = () => h.applySystemStatusChange.mock.calls;

beforeEach(() => {
  vi.clearAllMocks();
  h.selectQueue.length = 0;
  h.wheres.length = 0;
  h.orderBys.length = 0;
  h.upsertExternalLinkRow.mockResolvedValue({
    created: true,
    changed: true,
    skipped: false,
    stateKept: false,
  });
  h.applySystemStatusChange.mockResolvedValue({ changed: true });
  h.statusIdByRole.mockResolvedValue("s-review");
  h.doneStatus.mockResolvedValue({ id: "s-done", role: "done" });
});

describe("which cards an event reads", () => {
  it("matching reads only the binding's workspace", async () => {
    h.selectQueue.push([card()]);
    await applyGithubEvent(binding(), pr(), "d-1");

    const where = render(h.wheres[0]);
    expect(where.sql).toContain('"task"."workspace_id" =');
    expect(where.sql).toContain('"task"."seq_number" in');
    expect(where.sql).toContain('"task"."deleted_at" is null');
    expect(where.params).toEqual(expect.arrayContaining(["ws-1", 3]));
    // Never a task id or a workspace the event itself names.
    expect(where.params).not.toContain("acme/web");
  });

  it("takes the oldest task when two share a number, by creation time", async () => {
    h.selectQueue.push([card({ id: "t3-old" }), card({ id: "t3-new" })]);
    await applyGithubEvent(binding(), pr(), "d-1");
    const order = h.orderBys[0].map((o) => render(o).sql);
    expect(order[0]).toContain('"task"."created_at" asc');
    expect(linkCalls().every(([i]) => i.taskId === "t3-old")).toBe(true);
  });

  it("reads keys from the branch, the title and the body, at most ten", async () => {
    h.selectQueue.push([]);
    await applyGithubEvent(
      binding(),
      pr({
        headRef: "kan-1-a",
        title: "kan-2 and KAN-3",
        body: "also KAN-4 KAN-5 KAN-6 KAN-7 KAN-8 KAN-9 KAN-10 KAN-11 KAN-12 KAN-13",
      }),
      "d-1"
    );
    const where = render(h.wheres[0]);
    expect(where.params.filter((p) => typeof p === "number")).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it("does nothing, and reads nothing, without a card key prefix or a key", async () => {
    expect(
      await applyGithubEvent(binding({ cardKeyPrefix: null }), pr(), "d-1")
    ).toEqual({ changedTaskIds: [] });
    expect(
      await applyGithubEvent(
        binding(),
        pr({ headRef: "main", title: "no key", body: "" }),
        "d-1"
      )
    ).toEqual({ changedTaskIds: [] });
    expect(h.wheres).toHaveLength(0);
    expect(linkCalls()).toHaveLength(0);
  });

  it("a key with no card in this workspace changes nothing", async () => {
    h.selectQueue.push([]);
    expect(await applyGithubEvent(binding(), pr(), "d-1")).toEqual({
      changedTaskIds: [],
    });
    expect(linkCalls()).toHaveLength(0);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("pull request links", () => {
  it("opened moves todo to the first in_review status and links the PR open", async () => {
    h.selectQueue.push([card()]);
    const res = await applyGithubEvent(binding(), pr(), "d-1");

    expect(res).toEqual({ changedTaskIds: ["t3"] });
    const prLink = linkCalls().find(([i]) => i.kind === "pull_request");
    expect(prLink?.[0]).toMatchObject({
      taskId: "t3",
      workspaceId: "ws-1",
      kind: "pull_request",
      url: "https://github.com/Acme/Web/pull/12",
      externalId: "acme/web#12",
      title: "Add login",
      state: "open",
      provider: "github",
      keepTerminalState: true,
    });
    expect(prLink?.[1]).toMatchObject({
      userId: "system:github",
      meta: { source: "github", delivery: "d-1" },
    });
    expect(h.statusIdByRole).toHaveBeenCalledWith(
      expect.anything(),
      "l1",
      "in_review"
    );
    expect(moveCalls()).toHaveLength(1);
    expect(moveCalls()[0][0]).toMatchObject({
      taskId: "t3",
      workspaceId: "ws-1",
      statusId: "s-review",
      writer: { userId: "system:github" },
    });
  });

  it("truncates the link title to 200 characters", async () => {
    h.selectQueue.push([card()]);
    await applyGithubEvent(
      binding(),
      pr({ title: `KAN-3 ${"x".repeat(400)}` }),
      "d-1"
    );
    const prLink = linkCalls().find(([i]) => i.kind === "pull_request");
    expect([...(prLink?.[0].title as string)]).toHaveLength(200);
  });

  it("a draft PR links as draft and moves nothing", async () => {
    h.selectQueue.push([card()]);
    await applyGithubEvent(binding(), pr({ draft: true }), "d-1");
    expect(
      linkCalls().find(([i]) => i.kind === "pull_request")?.[0].state
    ).toBe("draft");
    expect(moveCalls()).toHaveLength(0);
  });

  it("ready_for_review moves a card the draft left alone", async () => {
    h.selectQueue.push([card()]);
    await applyGithubEvent(
      binding(),
      pr({ action: "ready_for_review" }),
      "d-1"
    );
    expect(moveCalls()).toHaveLength(1);
  });

  it("edited and converted_to_draft link but never move", async () => {
    for (const action of ["edited", "converted_to_draft"] as const) {
      h.selectQueue.push([card()]);
      await applyGithubEvent(
        binding(),
        pr({ action, draft: action === "converted_to_draft" }),
        "d-1"
      );
    }
    expect(linkCalls().length).toBeGreaterThan(0);
    expect(moveCalls()).toHaveLength(0);
  });

  it("closed without a merge links closed and moves nothing", async () => {
    h.selectQueue.push([card()]);
    await applyGithubEvent(
      binding(),
      pr({ action: "closed", closed: true, body: "Fixes KAN-3" }),
      "d-1"
    );
    expect(
      linkCalls().find(([i]) => i.kind === "pull_request")?.[0].state
    ).toBe("closed");
    expect(moveCalls()).toHaveLength(0);
  });

  it("merged with Fixes KAN-3 moves to done", async () => {
    h.selectQueue.push([
      card({
        statusId: "s-rev",
        statusType: "ACTIVE",
        statusRole: "in_review",
      }),
    ]);
    await applyGithubEvent(
      binding(),
      pr({ action: "closed", closed: true, merged: true, body: "Fixes KAN-3" }),
      "d-1"
    );
    expect(
      linkCalls().find(([i]) => i.kind === "pull_request")?.[0].state
    ).toBe("merged");
    // A merge never files a card as cancelled, so the pick leaves cancelled out
    // and a later plain CLOSED status can be the target.
    expect(h.doneStatus).toHaveBeenCalledWith(expect.anything(), "l1", {
      excludeCancelled: true,
    });
    expect(moveCalls()).toHaveLength(1);
    expect(moveCalls()[0][0]).toMatchObject({ statusId: "s-done" });
  });

  it("merged without a keyword only changes the state", async () => {
    h.selectQueue.push([
      card({ statusType: "ACTIVE", statusRole: "in_review" }),
    ]);
    await applyGithubEvent(
      binding(),
      pr({
        action: "closed",
        closed: true,
        merged: true,
        title: "KAN-3 login",
        body: "Relates to KAN-3, not fixing it",
      }),
      "d-1"
    );
    expect(
      linkCalls().find(([i]) => i.kind === "pull_request")?.[0].state
    ).toBe("merged");
    expect(moveCalls()).toHaveLength(0);
  });

  it("a closing keyword in the title or the branch does not count, only the body", async () => {
    h.selectQueue.push([
      card({ statusType: "ACTIVE", statusRole: "in_review" }),
    ]);
    await applyGithubEvent(
      binding(),
      pr({
        action: "closed",
        closed: true,
        merged: true,
        title: "Fixes KAN-3",
        headRef: "fixes-kan-3",
        body: "",
      }),
      "d-1"
    );
    expect(moveCalls()).toHaveLength(0);
  });

  it("only the keys that follow a closing keyword move to done", async () => {
    h.selectQueue.push([
      card({
        id: "t3",
        seqNumber: 3,
        statusType: "ACTIVE",
        statusRole: "in_review",
      }),
      card({
        id: "t4",
        seqNumber: 4,
        statusType: "ACTIVE",
        statusRole: "in_review",
      }),
    ]);
    await applyGithubEvent(
      binding(),
      pr({
        action: "closed",
        closed: true,
        merged: true,
        title: "KAN-3 and KAN-4",
        body: "Fixes KAN-3. See KAN-4.",
      }),
      "d-1"
    );
    expect(moveCalls().map(([i]) => i.taskId)).toEqual(["t3"]);
  });

  it("a merge into a branch that is not the default branch does not move to done", async () => {
    h.selectQueue.push([
      card({ statusType: "ACTIVE", statusRole: "in_review" }),
    ]);
    await applyGithubEvent(
      binding(),
      pr({
        action: "closed",
        closed: true,
        merged: true,
        body: "Fixes KAN-3",
        baseRef: "staging",
        defaultBranch: "main",
      }),
      "d-1"
    );
    expect(
      linkCalls().find(([i]) => i.kind === "pull_request")?.[0].state
    ).toBe("merged");
    expect(moveCalls()).toHaveLength(0);
  });

  it("a merge with no known default branch does not move to done", async () => {
    h.selectQueue.push([
      card({ statusType: "ACTIVE", statusRole: "in_review" }),
    ]);
    await applyGithubEvent(
      binding(),
      pr({
        action: "closed",
        closed: true,
        merged: true,
        body: "Fixes KAN-3",
        defaultBranch: null,
      }),
      "d-1"
    );
    expect(moveCalls()).toHaveLength(0);
  });

  it("only a reopen may take a link back from merged or closed", async () => {
    for (const action of [
      "opened",
      "edited",
      "ready_for_review",
      "reopened",
    ] as const) {
      h.selectQueue.push([card()]);
      await applyGithubEvent(binding(), pr({ action }), "d-1");
    }
    const flags = linkCalls()
      .filter(([i]) => i.kind === "pull_request")
      .map(([i]) => i.keepTerminalState);
    expect(flags).toEqual([true, true, true, false]);
  });
});

describe("branch links", () => {
  it("a branch create links the branch and moves todo to in_progress", async () => {
    h.selectQueue.push([card()]);
    h.statusIdByRole.mockResolvedValue("s-progress");
    const res = await applyGithubEvent(binding(), branch(), "d-2");

    expect(res).toEqual({ changedTaskIds: ["t3"] });
    expect(linkCalls()).toHaveLength(1);
    expect(linkCalls()[0][0]).toMatchObject({
      taskId: "t3",
      kind: "branch",
      url: "https://github.com/Acme/Web/tree/kan-3-login",
      externalId: "acme/web:kan-3-login",
      title: null,
      state: null,
      provider: "github",
    });
    expect(h.statusIdByRole).toHaveBeenCalledWith(
      expect.anything(),
      "l1",
      "in_progress"
    );
    expect(moveCalls()[0][0]).toMatchObject({ statusId: "s-progress" });
  });

  it("encodes each path segment of the branch url and keeps external_id raw", async () => {
    h.selectQueue.push([card()]);
    await applyGithubEvent(
      binding(),
      branch({ branch: "kan-3/fix#1?x=100%" }),
      "d-2"
    );
    expect(linkCalls()[0][0]).toMatchObject({
      url: "https://github.com/Acme/Web/tree/kan-3/fix%231%3Fx%3D100%25",
      externalId: "acme/web:kan-3/fix#1?x=100%",
    });
  });

  it("a pull request also links its head branch", async () => {
    h.selectQueue.push([card()]);
    await applyGithubEvent(binding(), pr(), "d-1");
    const link = linkCalls().find(([i]) => i.kind === "branch");
    expect(link?.[0]).toMatchObject({
      url: "https://github.com/Acme/Web/tree/kan-3-login",
      externalId: "acme/web:kan-3-login",
      state: null,
    });
  });

  it("a pull request from a fork gets no branch link", async () => {
    h.selectQueue.push([card()]);
    await applyGithubEvent(binding(), pr({ forkHead: true }), "d-1");
    expect(linkCalls().some(([i]) => i.kind === "branch")).toBe(false);
    expect(linkCalls().some(([i]) => i.kind === "pull_request")).toBe(true);
  });
});

describe("moves by status role", () => {
  const rule = (name: "review" | "start" | "finish") =>
    ({ review: canReviewFrom, start: canStartFrom, finish: canFinishFrom })[
      name
    ];
  const cur = (type: "OPEN" | "ACTIVE" | "CLOSED", role: string | null) =>
    ({ type, role }) as never;

  it("review moves from backlog, todo, on_hold, in_progress, blocked and an unlabeled OPEN status", () => {
    const ok = rule("review");
    for (const role of ["backlog", "todo", "on_hold"]) {
      expect(ok(cur("OPEN", role))).toBe(true);
    }
    for (const role of ["in_progress", "blocked"]) {
      expect(ok(cur("ACTIVE", role))).toBe(true);
    }
    expect(ok(cur("OPEN", null))).toBe(true);
  });

  it("no role on an ACTIVE status is left alone", () => {
    for (const name of ["review", "start", "finish"] as const) {
      // finish is the one rule that may leave an unlabeled ACTIVE status.
      expect(rule(name)(cur("ACTIVE", null))).toBe(name === "finish");
    }
  });

  it("never moves out of done, cancelled or waiting_on_owner", () => {
    for (const name of ["review", "start", "finish"] as const) {
      expect(rule(name)(cur("CLOSED", "done"))).toBe(false);
      expect(rule(name)(cur("CLOSED", "cancelled"))).toBe(false);
      expect(rule(name)(cur("ACTIVE", "waiting_on_owner"))).toBe(false);
      // Any CLOSED status, labeled or not.
      expect(rule(name)(cur("CLOSED", null))).toBe(false);
    }
  });

  it("start moves from backlog, todo, on_hold and an unlabeled OPEN status only", () => {
    const ok = rule("start");
    for (const role of ["backlog", "todo", "on_hold"]) {
      expect(ok(cur("OPEN", role))).toBe(true);
    }
    expect(ok(cur("OPEN", null))).toBe(true);
    expect(ok(cur("ACTIVE", "in_progress"))).toBe(false);
    expect(ok(cur("ACTIVE", "in_review"))).toBe(false);
    expect(ok(cur("ACTIVE", "blocked"))).toBe(false);
  });

  it("review does not move a card that is already in review", () => {
    expect(rule("review")(cur("ACTIVE", "in_review"))).toBe(false);
  });

  it("finish moves from any open or active status except waiting_on_owner", () => {
    const ok = rule("finish");
    expect(ok(cur("OPEN", "todo"))).toBe(true);
    expect(ok(cur("ACTIVE", "in_review"))).toBe(true);
    expect(ok(cur("ACTIVE", null))).toBe(true);
  });

  it("the move carries the rule, so the status service re-checks it under the lock", async () => {
    h.selectQueue.push([card()]);
    await applyGithubEvent(binding(), pr(), "d-1");
    expect(moveCalls()[0][0].allowFrom).toBe(canReviewFrom);
  });

  it("a card whose status already fails the rule is not sent to the status service", async () => {
    h.selectQueue.push([card({ statusType: "CLOSED", statusRole: "done" })]);
    await applyGithubEvent(binding(), pr(), "d-1");
    expect(moveCalls()).toHaveLength(0);
    expect(h.statusIdByRole).not.toHaveBeenCalled();
  });

  it("no role on an ACTIVE status is left alone, in the effect too", async () => {
    h.selectQueue.push([card({ statusType: "ACTIVE", statusRole: null })]);
    await applyGithubEvent(binding(), pr(), "d-1");
    expect(moveCalls()).toHaveLength(0);
  });

  it("an unlabeled OPEN status is treated as not started", async () => {
    h.selectQueue.push([card({ statusType: "OPEN", statusRole: null })]);
    await applyGithubEvent(binding(), pr(), "d-1");
    expect(moveCalls()).toHaveLength(1);
  });

  it("auto_status off links only", async () => {
    h.selectQueue.push([card()]);
    const res = await applyGithubEvent(
      binding({ autoStatus: false }),
      pr(),
      "d-1"
    );
    expect(res).toEqual({ changedTaskIds: ["t3"] });
    expect(linkCalls().length).toBeGreaterThan(0);
    expect(moveCalls()).toHaveLength(0);
    expect(h.statusIdByRole).not.toHaveBeenCalled();
  });

  it("an archived task is linked, not moved", async () => {
    h.selectQueue.push([card({ isArchived: true })]);
    await applyGithubEvent(binding(), pr(), "d-1");
    expect(linkCalls().length).toBeGreaterThan(0);
    expect(moveCalls()).toHaveLength(0);
  });

  it.each([
    ["list", { listArchived: true }],
    ["project", { spaceArchived: true }],
  ])(
    "a card in an archived %s is linked, not moved or notified",
    async (_place, flags) => {
      h.selectQueue.push([card(flags)]);
      const res = await applyGithubEvent(binding(), pr(), "d-1");
      expect(linkCalls().length).toBeGreaterThan(0);
      expect(res).toEqual({ changedTaskIds: ["t3"] });
      expect(h.statusIdByRole).not.toHaveBeenCalled();
      expect(moveCalls()).toHaveLength(0);
    }
  );

  it("a merge in an archived project links the pull request and moves nothing", async () => {
    h.selectQueue.push([
      card({
        statusType: "ACTIVE",
        statusRole: "in_review",
        spaceArchived: true,
      }),
    ]);
    await applyGithubEvent(
      binding(),
      pr({ action: "closed", closed: true, merged: true, body: "Fixes KAN-3" }),
      "d-1"
    );
    expect(linkCalls().length).toBeGreaterThan(0);
    expect(h.doneStatus).not.toHaveBeenCalled();
    expect(moveCalls()).toHaveLength(0);
  });

  it("a task with no list or no status is linked, not moved", async () => {
    h.selectQueue.push([card({ listId: null })]);
    await applyGithubEvent(binding(), pr(), "d-1");
    h.selectQueue.push([
      card({ statusId: null, statusType: null, statusRole: null }),
    ]);
    await applyGithubEvent(binding(), pr(), "d-1");
    expect(linkCalls().length).toBeGreaterThan(0);
    expect(moveCalls()).toHaveLength(0);
  });

  it("a list without the target status role moves nothing", async () => {
    h.selectQueue.push([card()]);
    h.statusIdByRole.mockResolvedValue(null);
    await applyGithubEvent(binding(), pr(), "d-1");
    expect(moveCalls()).toHaveLength(0);
  });

  it("a list with no closed status moves nothing on merge", async () => {
    h.selectQueue.push([
      card({ statusType: "ACTIVE", statusRole: "in_review" }),
    ]);
    h.doneStatus.mockResolvedValue(null);
    await applyGithubEvent(
      binding(),
      pr({ action: "closed", closed: true, merged: true, body: "Fixes KAN-3" }),
      "d-1"
    );
    expect(moveCalls()).toHaveLength(0);
  });

  it("a list whose only closed status is cancelled moves nothing on merge", async () => {
    h.selectQueue.push([
      card({ statusType: "ACTIVE", statusRole: "in_review" }),
    ]);
    // The pick leaves cancelled out, so such a list answers null.
    h.doneStatus.mockResolvedValue(null);
    await applyGithubEvent(
      binding(),
      pr({ action: "closed", closed: true, merged: true, body: "Fixes KAN-3" }),
      "d-1"
    );
    expect(moveCalls()).toHaveLength(0);
  });

  it("a late open that left the link's state alone does not move the card", async () => {
    h.selectQueue.push([card()]);
    h.upsertExternalLinkRow.mockResolvedValue({
      created: false,
      changed: false,
      skipped: false,
      stateKept: true,
    });
    const res = await applyGithubEvent(binding(), pr(), "d-1");
    expect(moveCalls()).toHaveLength(0);
    expect(res.changedTaskIds).toEqual([]);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("a refresh that fails does not fail the delivery or skip the next card", async () => {
    h.selectQueue.push([
      card(),
      card({ id: "t4", seqNumber: 4, statusId: "s-todo" }),
    ]);
    h.refreshWorkspace.mockRejectedValueOnce(new TypeError("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await applyGithubEvent(
      binding(),
      pr({ title: "KAN-3 and KAN-4" }),
      "d-1"
    );
    expect(res.changedTaskIds).toEqual(["t3", "t4"]);
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls.flat().join(" ")).toContain("TypeError");
    expect(spy.mock.calls.flat().join(" ")).not.toContain("boom");
    spy.mockRestore();
  });

  it("a card already in the target status is not asked to move", async () => {
    h.selectQueue.push([
      card({ statusId: "s-review", statusType: "OPEN", statusRole: "todo" }),
    ]);
    await applyGithubEvent(binding(), pr(), "d-1");
    expect(moveCalls()).toHaveLength(0);
  });
});

describe("what is refreshed", () => {
  it("the 51st link is skipped without error", async () => {
    h.selectQueue.push([card()]);
    h.upsertExternalLinkRow.mockResolvedValue({
      created: false,
      changed: false,
      skipped: true,
    });
    h.applySystemStatusChange.mockResolvedValue({ changed: false });
    await expect(applyGithubEvent(binding(), pr(), "d-1")).resolves.toEqual({
      changedTaskIds: [],
    });
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("refreshWorkspace runs once per changed task", async () => {
    h.selectQueue.push([
      card({ id: "t3", seqNumber: 3 }),
      card({ id: "t4", seqNumber: 4, listId: null, spaceId: "sp-2" }),
      card({ id: "t5", seqNumber: 5 }),
    ]);
    // t5 changes nothing: its links and status are already right.
    h.upsertExternalLinkRow.mockImplementation(
      async (i: { taskId: string }) => ({
        created: false,
        changed: i.taskId !== "t5",
        skipped: false,
      })
    );
    h.applySystemStatusChange.mockImplementation(
      async (i: { taskId: string }) => ({ changed: i.taskId === "t3" })
    );

    const res = await applyGithubEvent(
      binding(),
      pr({ title: "KAN-3 KAN-4 KAN-5" }),
      "d-1"
    );

    expect(res.changedTaskIds).toEqual(["t3", "t4"]);
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(2);
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-1/list/l1"],
      { taskId: "t3" }
    );
    // A task with no list refreshes the project home and the workspace home.
    expect(h.refreshWorkspace).toHaveBeenCalledWith(
      "ws-1",
      ["/ws-1/sp-2", "/ws-1"],
      { taskId: "t4" }
    );
  });

  it("a status change alone counts as a change", async () => {
    h.selectQueue.push([card()]);
    h.upsertExternalLinkRow.mockResolvedValue({
      created: false,
      changed: false,
      skipped: false,
    });
    const res = await applyGithubEvent(binding(), pr(), "d-1");
    expect(res.changedTaskIds).toEqual(["t3"]);
  });

  it("a task with no project of its own refreshes the whole workspace", async () => {
    h.selectQueue.push([card({ spaceId: null, listId: null })]);
    await applyGithubEvent(binding(), pr(), "d-1");
    expect(h.refreshWorkspace).toHaveBeenCalledWith("ws-1", undefined, {
      taskId: "t3",
    });
  });

  it("a failing service reaches the caller, which releases the claim", async () => {
    h.selectQueue.push([card()]);
    h.upsertExternalLinkRow.mockRejectedValue(new Error("db down"));
    await expect(applyGithubEvent(binding(), pr(), "d-1")).rejects.toThrow(
      "db down"
    );
  });
});
