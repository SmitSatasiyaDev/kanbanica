import { describe, expect, it } from "vitest";
import type {
  ExternalLinkView,
  TaskLinkRef,
  TaskLinksView,
} from "@/lib/services/task-link-service";
import {
  countTaskLinks,
  hasLinksToShow,
  isHttpUrl,
  linkEnds,
} from "./task-links-ui";

const ref = (taskId: string): TaskLinkRef => ({
  taskId,
  seqNumber: 1,
  title: "Task",
  status: null,
  projectId: "sp-1",
  projectName: "Alpha",
});

const external = (id: string): ExternalLinkView => ({
  id,
  kind: "url",
  url: "https://example.com",
  title: null,
  state: null,
  provider: null,
  label: "example.com",
  createdAt: "2026-12-01T10:00:00.000Z",
});

const emptyLinks = (over: Partial<TaskLinksView> = {}): TaskLinksView => ({
  blockedBy: [],
  blocks: [],
  relatesTo: [],
  duplicateOf: null,
  duplicates: [],
  hiddenCount: 0,
  hiddenLinkCount: 0,
  hiddenDuplicateOf: false,
  ...over,
});

describe("linkEnds", () => {
  it("a related row is removed and re-added from this task", () => {
    expect(linkEnds("related", "this", "other")).toEqual({
      source: "this",
      target: "other",
      kind: "relates_to",
    });
  });

  it("the original of this task is linked from this task", () => {
    expect(linkEnds("duplicateOf", "this", "original")).toEqual({
      source: "this",
      target: "original",
      kind: "duplicate_of",
    });
  });

  it("a copy of this task owns the link, so it is the source", () => {
    expect(linkEnds("duplicates", "this", "copy")).toEqual({
      source: "copy",
      target: "this",
      kind: "duplicate_of",
    });
  });
});

describe("countTaskLinks", () => {
  it("counts related, the original, duplicates and external links", () => {
    expect(countTaskLinks(emptyLinks(), [])).toBe(0);
    expect(
      countTaskLinks(
        emptyLinks({
          relatesTo: [ref("a"), ref("b")],
          duplicateOf: ref("c"),
          duplicates: [ref("d")],
          // Blockers show in Dependencies, not here.
          blockedBy: [ref("e")],
          blocks: [ref("f")],
        }),
        [external("x"), external("y")]
      )
    ).toBe(6);
  });
});

describe("hasLinksToShow", () => {
  it("shows for an editor even with nothing to list", () => {
    expect(hasLinksToShow(emptyLinks(), [], true)).toBe(true);
  });

  it("hides for a viewer with nothing to see", () => {
    expect(hasLinksToShow(emptyLinks(), [], false)).toBe(false);
  });

  it("hides when the only hidden tasks are blockers", () => {
    expect(
      hasLinksToShow(
        emptyLinks({ hiddenCount: 2, hiddenLinkCount: 0 }),
        [],
        false
      )
    ).toBe(false);
  });

  it("shows for a viewer when a hidden link needs its note", () => {
    expect(
      hasLinksToShow(
        emptyLinks({ hiddenCount: 1, hiddenLinkCount: 1 }),
        [],
        false
      )
    ).toBe(true);
  });

  it("shows for a viewer when a link or external link is listed", () => {
    expect(
      hasLinksToShow(emptyLinks({ relatesTo: [ref("a")] }), [], false)
    ).toBe(true);
    expect(hasLinksToShow(emptyLinks(), [external("x")], false)).toBe(true);
  });
});

describe("isHttpUrl", () => {
  it("accepts http and https only", () => {
    expect(isHttpUrl("https://github.com/o/r/pull/1")).toBe(true);
    expect(isHttpUrl("HTTP://example.com")).toBe(true);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl("data:text/html,hi")).toBe(false);
    expect(isHttpUrl("ftp://example.com")).toBe(false);
    expect(isHttpUrl(" https://example.com")).toBe(false);
  });
});
