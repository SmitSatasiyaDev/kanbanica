import { describe, expect, it } from "vitest";
import {
  DUPLICATE_ALREADY_ERROR,
  DUPLICATE_CHAIN_ERROR,
  EXTERNAL_LINK_KINDS,
  EXTERNAL_LINK_LIMIT_ERROR,
  EXTERNAL_LINK_NOT_FOUND,
  EXTERNAL_URL_ERROR,
  EXTERNAL_URL_MAX_LENGTH,
  externalLinkLabel,
  LINK_CROSS_WORKSPACE_ERROR,
  LINK_CYCLE_ERROR,
  LINK_LIMIT_ERROR,
  LINK_SELF_ERROR,
  LINK_TARGET_NOT_FOUND,
  LINK_TYPES,
  MAX_EXTERNAL_LINKS_PER_TASK,
  MAX_TASK_LINKS_PER_TASK,
  normalizeRelatedPair,
  PR_STATE_KIND_ERROR,
  PR_STATES,
  parseExternalUrl,
  TASK_LINK_KINDS,
} from "@/lib/task-links";

describe("link constants", () => {
  it("lists the link types, kinds and states", () => {
    expect([...LINK_TYPES]).toEqual([
      "blocks",
      "blocked_by",
      "relates_to",
      "duplicate_of",
    ]);
    expect([...TASK_LINK_KINDS]).toEqual(["relates_to", "duplicate_of"]);
    expect([...EXTERNAL_LINK_KINDS]).toEqual([
      "pull_request",
      "branch",
      "commit",
      "url",
    ]);
    expect([...PR_STATES]).toEqual(["open", "draft", "merged", "closed"]);
    expect(MAX_TASK_LINKS_PER_TASK).toBe(100);
    expect(MAX_EXTERNAL_LINKS_PER_TASK).toBe(50);
    expect(EXTERNAL_URL_MAX_LENGTH).toBe(2000);
  });

  it("carries the exact error copy", () => {
    expect(LINK_SELF_ERROR).toBe("A task can't be linked to itself.");
    expect(LINK_TARGET_NOT_FOUND).toBe("Target task not found");
    expect(LINK_CROSS_WORKSPACE_ERROR).toBe(
      "Tasks in different workspaces can't be linked."
    );
    expect(LINK_CYCLE_ERROR).toBe(
      "Adding this dependency would create a circular reference"
    );
    expect(DUPLICATE_ALREADY_ERROR).toBe(
      "This task is already marked as a duplicate of another task. Unlink it first."
    );
    expect(DUPLICATE_CHAIN_ERROR).toBe(
      "That task is itself a duplicate. Link to the original task instead."
    );
    expect(LINK_LIMIT_ERROR).toBe("A task can have at most 100 links.");
    expect(EXTERNAL_URL_ERROR).toBe(
      "url must be an http or https URL of at most 2000 characters, with no user name or password."
    );
    expect(PR_STATE_KIND_ERROR).toBe("state is only for pull_request links.");
    expect(EXTERNAL_LINK_LIMIT_ERROR).toBe(
      "A task can have at most 50 external links."
    );
    expect(EXTERNAL_LINK_NOT_FOUND).toBe("External link not found");
  });
});

describe("normalizeRelatedPair", () => {
  it("puts the smaller id first, whichever way round the ids come", () => {
    expect(normalizeRelatedPair("b", "a")).toEqual({
      taskId: "a",
      targetTaskId: "b",
    });
    expect(normalizeRelatedPair("a", "b")).toEqual({
      taskId: "a",
      targetTaskId: "b",
    });
  });

  it("orders by code unit like Postgres COLLATE C, so digits sort before letters and uppercase before lowercase", () => {
    expect(normalizeRelatedPair("a1", "B1")).toEqual({
      taskId: "B1",
      targetTaskId: "a1",
    });
    expect(normalizeRelatedPair("z", "9")).toEqual({
      taskId: "9",
      targetTaskId: "z",
    });
  });
});

describe("parseExternalUrl", () => {
  it("reads a GitHub pull request", () => {
    expect(parseExternalUrl("https://github.com/o/r/pull/12")).toEqual({
      url: "https://github.com/o/r/pull/12",
      kind: "pull_request",
      provider: "github",
      label: "o/r#12",
      externalId: "o/r#12",
    });
  });

  it("reads a GitHub commit and shortens the label to 7 characters", () => {
    expect(
      parseExternalUrl("https://github.com/o/r/commit/abc1234def5678")
    ).toEqual({
      url: "https://github.com/o/r/commit/abc1234def5678",
      kind: "commit",
      provider: "github",
      label: "o/r@abc1234",
      externalId: "o/r@abc1234def5678",
    });
  });

  it("reads a GitHub branch, slashes included", () => {
    expect(parseExternalUrl("https://github.com/o/r/tree/feat/x")).toEqual({
      url: "https://github.com/o/r/tree/feat/x",
      kind: "branch",
      provider: "github",
      label: "o/r:feat/x",
      externalId: "o/r:feat/x",
    });
  });

  it("reads a GitLab merge request, also under a subgroup", () => {
    expect(
      parseExternalUrl("https://gitlab.com/group/proj/-/merge_requests/7")
    ).toEqual({
      url: "https://gitlab.com/group/proj/-/merge_requests/7",
      kind: "pull_request",
      provider: "gitlab",
      label: "group/proj!7",
      externalId: "group/proj!7",
    });
    expect(
      parseExternalUrl("https://gitlab.com/g/sub/proj/-/merge_requests/7")
    ).toMatchObject({ kind: "pull_request", label: "g/sub/proj!7" });
  });

  it("reads a GitLab commit and branch", () => {
    expect(
      parseExternalUrl("https://gitlab.com/group/proj/-/commit/abc1234def")
    ).toMatchObject({
      kind: "commit",
      provider: "gitlab",
      label: "group/proj@abc1234",
      externalId: "group/proj@abc1234def",
    });
    expect(
      parseExternalUrl("https://gitlab.com/group/proj/-/tree/feat/x")
    ).toMatchObject({
      kind: "branch",
      provider: "gitlab",
      label: "group/proj:feat/x",
      externalId: "group/proj:feat/x",
    });
  });

  it("treats any other address as a plain url with host and path as label", () => {
    expect(parseExternalUrl("https://example.com/a")).toEqual({
      url: "https://example.com/a",
      kind: "url",
      provider: null,
      label: "example.com/a",
      externalId: null,
    });
    expect(parseExternalUrl("https://github.com/o/r/issues/3")).toMatchObject({
      kind: "url",
      provider: null,
      label: "github.com/o/r/issues/3",
    });
    expect(parseExternalUrl("https://example.com")).toMatchObject({
      label: "example.com",
    });
  });

  it("keeps the query and fragment of a plain url", () => {
    expect(parseExternalUrl("https://example.com/a?x=1#f")?.url).toBe(
      "https://example.com/a?x=1#f"
    );
  });

  it("trims the input", () => {
    expect(parseExternalUrl("  https://example.com/a \n")?.url).toBe(
      "https://example.com/a"
    );
  });

  it("canonicalizes every form of one pull request to one url", () => {
    const forms = [
      "https://github.com/o/r/pull/7",
      "https://github.com/o/r/pull/7/",
      "https://github.com/o/r/pull/7/files",
      "https://github.com/o/r/pull/7/commits",
      "https://github.com/o/r/pull/7/checks",
      "https://github.com/o/r/pull/7#issuecomment-1",
      "https://github.com/o/r/pull/7/files?diff=split#diff-abc",
      "https://www.github.com/o/r/pull/7",
      "https://GitHub.com/o/r/pull/7",
    ];
    for (const form of forms) {
      expect(parseExternalUrl(form)).toMatchObject({
        url: "https://github.com/o/r/pull/7",
        externalId: "o/r#7",
      });
    }
  });

  it("canonicalizes GitLab merge request suffixes, a trailing slash and a query", () => {
    for (const form of [
      "https://gitlab.com/group/proj/-/merge_requests/7/diffs",
      "https://gitlab.com/group/proj/-/merge_requests/7/commits?x=1",
      "https://gitlab.com/group/proj/-/merge_requests/7/",
      "https://gitlab.com/group/proj/-/merge_requests/7#note_1",
    ]) {
      expect(parseExternalUrl(form)?.url).toBe(
        "https://gitlab.com/group/proj/-/merge_requests/7"
      );
    }
  });

  it("canonicalizes a commit and a branch url by dropping query, fragment and trailing slash", () => {
    expect(
      parseExternalUrl("https://github.com/o/r/commit/abc1234/?w=1#diff")?.url
    ).toBe("https://github.com/o/r/commit/abc1234");
    expect(
      parseExternalUrl("https://github.com/o/r/tree/feat/x/?q=1#readme")?.url
    ).toBe("https://github.com/o/r/tree/feat/x");
  });

  it("lowercases the repo path and the sha in externalId, and keeps the typed case in url and label", () => {
    expect(parseExternalUrl("https://github.com/Acme/Web/pull/12")).toEqual({
      url: "https://github.com/Acme/Web/pull/12",
      kind: "pull_request",
      provider: "github",
      label: "Acme/Web#12",
      externalId: "acme/web#12",
    });
    expect(
      parseExternalUrl("https://github.com/Acme/Web/commit/ABC1234DEF")
    ).toMatchObject({
      label: "Acme/Web@ABC1234",
      externalId: "acme/web@abc1234def",
    });
    expect(
      parseExternalUrl("https://gitlab.com/Group/Proj/-/merge_requests/7")
    ).toMatchObject({
      url: "https://gitlab.com/Group/Proj/-/merge_requests/7",
      label: "Group/Proj!7",
      externalId: "group/proj!7",
    });
    expect(
      parseExternalUrl("https://gitlab.com/Group/Proj/-/commit/ABC1234DEF")
    ).toMatchObject({ externalId: "group/proj@abc1234def" });
  });

  it("gives two case variants of one repo the same externalId", () => {
    expect(
      parseExternalUrl("https://github.com/Acme/Web/pull/12")?.externalId
    ).toBe(parseExternalUrl("https://github.com/acme/web/pull/12")?.externalId);
  });

  it("keeps the case of a branch name in externalId, since branch names are case-sensitive", () => {
    expect(
      parseExternalUrl("https://github.com/Acme/Web/tree/Feat/X")
    ).toMatchObject({ externalId: "acme/web:Feat/X" });
    expect(
      parseExternalUrl("https://gitlab.com/Group/Proj/-/tree/Feat/X")
    ).toMatchObject({ externalId: "group/proj:Feat/X" });
  });

  it("does not read a malformed pull request path as one", () => {
    expect(parseExternalUrl("https://github.com/o/r/pull/abc")).toMatchObject({
      kind: "url",
    });
    expect(parseExternalUrl("https://github.com/o/pull/12")).toMatchObject({
      kind: "url",
    });
  });

  it("refuses anything that is not a plain http or https address", () => {
    expect(parseExternalUrl("javascript:alert(1)")).toBeNull();
    expect(parseExternalUrl("ftp://x")).toBeNull();
    expect(parseExternalUrl("https://u:p@github.com/o/r")).toBeNull();
    expect(parseExternalUrl("https://u@github.com/o/r")).toBeNull();
    expect(parseExternalUrl("not a url")).toBeNull();
    expect(parseExternalUrl("")).toBeNull();
    expect(parseExternalUrl("   ")).toBeNull();
  });

  it("refuses 2001 characters and accepts 2000", () => {
    const base = "https://example.com/";
    expect(parseExternalUrl(base + "a".repeat(2001 - base.length))).toBeNull();
    expect(
      parseExternalUrl(base + "a".repeat(2000 - base.length))
    ).not.toBeNull();
  });
});

describe("externalLinkLabel", () => {
  it("derives the label from the stored url and kind", () => {
    expect(
      externalLinkLabel("https://github.com/o/r/pull/12", "pull_request")
    ).toBe("o/r#12");
    expect(
      externalLinkLabel("https://github.com/o/r/commit/abc1234def", "commit")
    ).toBe("o/r@abc1234");
    expect(
      externalLinkLabel("https://github.com/o/r/tree/feat/x", "branch")
    ).toBe("o/r:feat/x");
    expect(externalLinkLabel("https://example.com/a", "url")).toBe(
      "example.com/a"
    );
  });

  it("falls back to host and path when the url does not match the kind", () => {
    expect(externalLinkLabel("https://example.com/x/", "pull_request")).toBe(
      "example.com/x"
    );
    expect(externalLinkLabel("https://github.com/o/r/pull/12", "branch")).toBe(
      "github.com/o/r/pull/12"
    );
  });

  it("never throws on a value that is not a url", () => {
    expect(externalLinkLabel("nope", "url")).toBe("nope");
  });
});
