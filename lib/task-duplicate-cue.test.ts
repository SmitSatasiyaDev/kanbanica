import { describe, expect, it } from "vitest";
import type { TaskLinksView } from "@/lib/services/task-link-service";
import { duplicateCue } from "@/lib/task-duplicate-cue";

function links(partial: Partial<TaskLinksView> = {}): TaskLinksView {
  return {
    blockedBy: [],
    blocks: [],
    relatesTo: [],
    duplicateOf: null,
    duplicates: [],
    hiddenCount: 0,
    hiddenLinkCount: 0,
    hiddenDuplicateOf: false,
    ...partial,
  };
}

describe("duplicateCue", () => {
  it("is null for a task that is not a duplicate", () => {
    expect(duplicateCue(links())).toBeNull();
    expect(
      duplicateCue(links({ hiddenLinkCount: 2, hiddenCount: 2 }))
    ).toBeNull();
  });

  it("links to the original when the viewer can open it", () => {
    expect(
      duplicateCue(
        links({
          duplicateOf: {
            taskId: "t3",
            seqNumber: 3,
            title: "Checkout fails",
            status: null,
            projectId: "p1",
            projectName: "Web",
          },
        })
      )
    ).toEqual({
      kind: "visible",
      taskId: "t3",
      seqNumber: 3,
      title: "Checkout fails",
    });
  });

  it("says the original is hidden, with no task id, when the viewer can't open it", () => {
    const cue = duplicateCue({
      ...links({ hiddenLinkCount: 1, hiddenCount: 1 }),
      hiddenDuplicateOf: true,
    });
    expect(cue).toEqual({ kind: "hidden" });
  });

  it("reads a payload without the flag as not hidden", () => {
    expect(duplicateCue(links({ hiddenLinkCount: 1 }))).toBeNull();
  });
});
