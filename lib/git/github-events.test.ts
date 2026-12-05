import { describe, expect, it } from "vitest";
import type { GithubPullRequestEvent } from "./github-events";
import { parseGithubEvent, payloadRepo, STALE_EVENT_MS } from "./github-events";

const NOW = new Date("2026-12-05T12:00:00.000Z");

function pr(overrides: Record<string, unknown> = {}, action = "opened") {
  return {
    action,
    repository: { full_name: "Acme/Web", default_branch: "main" },
    pull_request: {
      number: 12,
      title: "Add login",
      body: "Fixes KAN-3",
      draft: false,
      merged: false,
      state: "open",
      updated_at: "2026-12-05T11:59:00Z",
      head: { ref: "kan-3-login", repo: { full_name: "Acme/Web" } },
      base: { ref: "main" },
      ...overrides,
    },
  };
}

describe("payloadRepo", () => {
  it("lowercases repository.full_name", () => {
    expect(payloadRepo({ repository: { full_name: "Acme/Web" } })).toBe(
      "acme/web"
    );
  });

  it("is null for anything else", () => {
    expect(payloadRepo(null)).toBeNull();
    expect(payloadRepo("x")).toBeNull();
    expect(payloadRepo({})).toBeNull();
    expect(payloadRepo({ repository: null })).toBeNull();
    expect(payloadRepo({ repository: { full_name: 5 } })).toBeNull();
    expect(payloadRepo({ repository: { full_name: "" } })).toBeNull();
  });
});

describe("parseGithubEvent", () => {
  it("answers a ping", () => {
    expect(
      parseGithubEvent("ping", { zen: "Keep it logically awesome." }, NOW)
    ).toEqual({ kind: "ping" });
  });

  it("ignores events it does not handle", () => {
    expect(parseGithubEvent("push", pr(), NOW)).toEqual({
      kind: "ignored",
      reason: "event",
    });
    expect(parseGithubEvent("issues", {}, NOW)).toEqual({
      kind: "ignored",
      reason: "event",
    });
  });

  it("maps the six PR actions and ignores others", () => {
    for (const action of [
      "opened",
      "reopened",
      "edited",
      "ready_for_review",
      "converted_to_draft",
      "closed",
    ]) {
      const event = parseGithubEvent("pull_request", pr({}, action), NOW);
      expect(event).toMatchObject({
        kind: "pull_request",
        action,
        repo: "acme/web",
        repoDisplay: "Acme/Web",
        number: 12,
        title: "Add login",
        body: "Fixes KAN-3",
        headRef: "kan-3-login",
        draft: false,
        merged: false,
      });
    }
    for (const action of [
      "synchronize",
      "labeled",
      "assigned",
      "review_requested",
      "locked",
    ]) {
      expect(parseGithubEvent("pull_request", pr({}, action), NOW)).toEqual({
        kind: "ignored",
        reason: "action",
      });
    }
  });

  it("reads draft and merged from the pull request", () => {
    const event = parseGithubEvent(
      "pull_request",
      pr({ draft: true, merged: true, state: "closed" }, "closed"),
      NOW
    ) as GithubPullRequestEvent;
    expect(event.draft).toBe(true);
    expect(event.merged).toBe(true);
    expect(event.closed).toBe(true);
  });

  it("reads the base branch, the default branch and whether the head is a fork", () => {
    const same = parseGithubEvent(
      "pull_request",
      pr(),
      NOW
    ) as GithubPullRequestEvent;
    expect(same).toMatchObject({
      baseRef: "main",
      defaultBranch: "main",
      forkHead: false,
    });
    const fork = parseGithubEvent(
      "pull_request",
      pr({ head: { ref: "x", repo: { full_name: "someone/web" } } }),
      NOW
    ) as GithubPullRequestEvent;
    expect(fork.forkHead).toBe(true);
    // A deleted fork has no head repo: the head branch is not in the base repo.
    const gone = parseGithubEvent(
      "pull_request",
      pr({ head: { ref: "x", repo: null } }),
      NOW
    ) as GithubPullRequestEvent;
    expect(gone.forkHead).toBe(true);
  });

  it("truncates title and body", () => {
    const event = parseGithubEvent(
      "pull_request",
      pr({ title: "t".repeat(900), body: "b".repeat(70_000) }),
      NOW
    ) as GithubPullRequestEvent;
    expect(event.title).toHaveLength(500);
    expect(event.body).toHaveLength(65_536);
  });

  it("a missing body reads as an empty string", () => {
    const event = parseGithubEvent(
      "pull_request",
      pr({ body: null }),
      NOW
    ) as GithubPullRequestEvent;
    expect(event.body).toBe("");
  });

  it("an event updated 8 days ago is stale", () => {
    const old = new Date(NOW.getTime() - 8 * 86_400_000).toISOString();
    expect(
      parseGithubEvent("pull_request", pr({ updated_at: old }), NOW)
    ).toEqual({ kind: "ignored", reason: "stale" });
  });

  it("an event updated just inside 7 days is not stale, and the limit is 7 days", () => {
    expect(STALE_EVENT_MS).toBe(7 * 86_400_000);
    const inside = new Date(
      NOW.getTime() - STALE_EVENT_MS + 1000
    ).toISOString();
    expect(
      parseGithubEvent("pull_request", pr({ updated_at: inside }), NOW).kind
    ).toBe("pull_request");
  });

  it("a pull request with no usable updated_at is stale", () => {
    expect(
      parseGithubEvent("pull_request", pr({ updated_at: undefined }), NOW)
    ).toEqual({ kind: "ignored", reason: "stale" });
    expect(
      parseGithubEvent("pull_request", pr({ updated_at: "not a date" }), NOW)
    ).toEqual({ kind: "ignored", reason: "stale" });
  });

  it("a malformed pull request payload is ignored", () => {
    expect(parseGithubEvent("pull_request", null, NOW)).toEqual({
      kind: "ignored",
      reason: "action",
    });
    expect(parseGithubEvent("pull_request", { action: "opened" }, NOW)).toEqual(
      { kind: "ignored", reason: "action" }
    );
    expect(parseGithubEvent("pull_request", pr({ number: 0 }), NOW)).toEqual({
      kind: "ignored",
      reason: "action",
    });
    expect(parseGithubEvent("pull_request", pr({ head: null }), NOW)).toEqual({
      kind: "ignored",
      reason: "action",
    });
  });

  it("a payload with no repository is ignored", () => {
    expect(
      parseGithubEvent(
        "pull_request",
        { action: "opened", pull_request: pr().pull_request },
        NOW
      )
    ).toEqual({ kind: "ignored", reason: "action" });
  });
});

describe("create events", () => {
  const create = (overrides: Record<string, unknown> = {}) => ({
    ref: "kan-3-login",
    ref_type: "branch",
    repository: {
      full_name: "Acme/Web",
      pushed_at: Math.floor(NOW.getTime() / 1000),
    },
    ...overrides,
  });

  it("a create of a branch maps to branch_created", () => {
    expect(parseGithubEvent("create", create(), NOW)).toEqual({
      kind: "branch_created",
      repo: "acme/web",
      repoDisplay: "Acme/Web",
      branch: "kan-3-login",
    });
  });

  it("a create of a tag is ignored", () => {
    expect(
      parseGithubEvent("create", create({ ref_type: "tag" }), NOW)
    ).toEqual({ kind: "ignored", reason: "action" });
  });

  it("create is never stale, even with an old pushed_at as epoch seconds or text", () => {
    const old = Math.floor((NOW.getTime() - 40 * 86_400_000) / 1000);
    for (const pushed_at of [
      old,
      new Date(old * 1000).toISOString(),
      undefined,
    ]) {
      expect(
        parseGithubEvent(
          "create",
          create({ repository: { full_name: "Acme/Web", pushed_at } }),
          NOW
        ).kind
      ).toBe("branch_created");
    }
  });

  it("a branch name with whitespace or control characters is ignored", () => {
    for (const ref of ["a b", "a\tb", "a\nb", "a\u0000b", ""]) {
      expect(parseGithubEvent("create", create({ ref }), NOW)).toEqual({
        kind: "ignored",
        reason: "action",
      });
    }
  });

  it("a branch name over 255 characters is ignored", () => {
    expect(
      parseGithubEvent("create", create({ ref: "a".repeat(256) }), NOW)
    ).toEqual({ kind: "ignored", reason: "action" });
  });
});
