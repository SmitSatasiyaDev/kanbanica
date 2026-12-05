import { beforeEach, describe, expect, it, vi } from "vitest";
import { dbState } from "@/test/authz-mock";

vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());

import { db } from "@/lib/db";
import { redactHiddenActivityTargets } from "@/lib/activity-redaction";

const row = (
  eventType: string,
  meta: Record<string, unknown> | null,
  id = `r-${eventType}`
) => ({ id, eventType, meta });

const open = (...ids: string[]) => vi.fn(async () => ids);

beforeEach(() => {
  dbState.reset();
});

describe("redactHiddenActivityTargets", () => {
  it("strips the target title and number when the target's project is closed to the viewer", async () => {
    dbState.selectQueue = [[{ id: "t9", spaceId: "sp-hidden" }]];
    const rows = [
      row("link_added", {
        kind: "relates_to",
        targetTaskId: "t9",
        target_title: "Secret plan",
        target_number: 45,
        source: "mcp",
      }),
    ];

    const [out] = await redactHiddenActivityTargets(rows, open("sp-1"));

    expect(out.meta).toEqual({
      kind: "relates_to",
      targetTaskId: "t9",
      source: "mcp",
    });
  });

  it("keeps the title when the viewer can open the target's project", async () => {
    dbState.selectQueue = [[{ id: "t2", spaceId: "sp-1" }]];
    const meta = {
      kind: "relates_to",
      targetTaskId: "t2",
      target_title: "Visible",
      target_number: 3,
    };

    const [out] = await redactHiddenActivityTargets(
      [row("link_removed", meta)],
      open("sp-1")
    );

    expect(out.meta).toEqual(meta);
  });

  it("keeps the title of a target in the reader's own project even when that project is archived", async () => {
    // getAccessibleSpaceIds leaves out archived projects, so the reader's own
    // project is added to the open set by the caller.
    dbState.selectQueue = [[{ id: "t2", spaceId: "sp-archived" }]];
    const meta = {
      kind: "relates_to",
      targetTaskId: "t2",
      target_title: "Same project",
      target_number: 3,
    };

    const [out] = await redactHiddenActivityTargets(
      [row("link_added", meta)],
      open("sp-1"),
      "sp-archived"
    );

    expect(out.meta).toEqual(meta);
  });

  it("still strips a target in another project when the reader's project is given", async () => {
    dbState.selectQueue = [[{ id: "t9", spaceId: "sp-hidden" }]];

    const [out] = await redactHiddenActivityTargets(
      [row("link_added", { targetTaskId: "t9", target_title: "Secret" })],
      open("sp-1"),
      "sp-archived"
    );

    expect(out.meta).toEqual({ targetTaskId: "t9" });
  });

  it("strips a same-project target in an archived project when the caller gives no project", async () => {
    dbState.selectQueue = [[{ id: "t2", spaceId: "sp-archived" }]];

    const [out] = await redactHiddenActivityTargets(
      [row("link_added", { targetTaskId: "t2", target_title: "Same project" })],
      open("sp-1")
    );

    expect(out.meta).toEqual({ targetTaskId: "t2" });
  });

  it("covers dependency rows by their depends_on_task_title", async () => {
    dbState.selectQueue = [
      [
        { id: "b-hidden", spaceId: "sp-hidden" },
        { id: "b-open", spaceId: "sp-1" },
      ],
    ];
    const rows = [
      row(
        "dependency_added",
        { dependsOnTaskId: "b-hidden", depends_on_task_title: "Secret" },
        "r1"
      ),
      row(
        "dependency_removed",
        { dependsOnTaskId: "b-open", depends_on_task_title: "Fine" },
        "r2"
      ),
    ];

    const out = await redactHiddenActivityTargets(rows, open("sp-1"));

    expect(out[0].meta).toEqual({ dependsOnTaskId: "b-hidden" });
    expect(out[1].meta).toEqual({
      dependsOnTaskId: "b-open",
      depends_on_task_title: "Fine",
    });
  });

  it("covers marked_duplicate rows by the original's title and number", async () => {
    dbState.selectQueue = [
      [
        { id: "o-hidden", spaceId: "sp-hidden" },
        { id: "o-open", spaceId: "sp-1" },
      ],
    ];
    const rows = [
      row(
        "marked_duplicate",
        {
          duplicateOfTaskId: "o-hidden",
          target_title: "Secret plan",
          target_number: 45,
          source: "mcp",
        },
        "r1"
      ),
      row(
        "marked_duplicate",
        {
          duplicateOfTaskId: "o-open",
          target_title: "Fine",
          target_number: 7,
        },
        "r2"
      ),
    ];

    const out = await redactHiddenActivityTargets(rows, open("sp-1"));

    expect(out[0].meta).toEqual({
      duplicateOfTaskId: "o-hidden",
      source: "mcp",
    });
    expect(out[1].meta).toEqual({
      duplicateOfTaskId: "o-open",
      target_title: "Fine",
      target_number: 7,
    });
  });

  it("matches marked_duplicate exactly, not as a prefix", async () => {
    const rows = [
      row("marked_duplicate_later", {
        duplicateOfTaskId: "t9",
        target_title: "keep",
      }),
    ];

    const out = await redactHiddenActivityTargets(rows, open());

    expect(out).toEqual(rows);
    expect(db.select).not.toHaveBeenCalled();
  });

  it("strips when the target no longer resolves (purged, or trashed)", async () => {
    dbState.selectQueue = [[]];
    const [out] = await redactHiddenActivityTargets(
      [
        row("link_added", {
          targetTaskId: "gone",
          target_title: "Old",
          target_number: 1,
        }),
      ],
      open("sp-1")
    );

    expect(out.meta).toEqual({ targetTaskId: "gone" });
  });

  it("strips a title that has no target id to check it against", async () => {
    const [out] = await redactHiddenActivityTargets(
      [row("link_added", { kind: "relates_to", target_title: "Orphan" })],
      open("sp-1")
    );

    expect(out.meta).toEqual({ kind: "relates_to" });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("looks the targets up in one query for the whole page", async () => {
    dbState.selectQueue = [
      [
        { id: "a", spaceId: "sp-hidden" },
        { id: "b", spaceId: "sp-hidden" },
        { id: "c", spaceId: "sp-hidden" },
      ],
    ];
    const rows = ["a", "b", "c", "a"].map((id, i) =>
      row(
        "link_added",
        { targetTaskId: id, target_title: `T-${id}`, target_number: i },
        `r${i}`
      )
    );

    const out = await redactHiddenActivityTargets(rows, open("sp-1"));

    expect(db.select).toHaveBeenCalledTimes(1);
    for (const r of out) {
      expect(r.meta).not.toHaveProperty("target_title");
      expect(r.meta).not.toHaveProperty("target_number");
    }
  });

  it("does not query, or resolve the viewer's projects, when no row names a target", async () => {
    const accessible = open("sp-1");
    const rows = [
      row("title_changed", { to: "x" }),
      row("link_added", { kind: "relates_to", targetTaskId: "t2" }),
      row("link_removed", null),
      row("dependency_added", { dependsOnTaskId: "t2" }),
    ];

    const out = await redactHiddenActivityTargets(rows, accessible);

    expect(out).toEqual(rows);
    expect(db.select).not.toHaveBeenCalled();
    expect(accessible).not.toHaveBeenCalled();
  });

  it("leaves other event types alone, even with a title key", async () => {
    const rows = [
      row("external_link_added", { target_title: "keep", label: "x" }),
    ];

    const out = await redactHiddenActivityTargets(rows, open());

    expect(out).toEqual(rows);
    expect(db.select).not.toHaveBeenCalled();
  });

  it("does not change the rows it was given", async () => {
    dbState.selectQueue = [[{ id: "t9", spaceId: "sp-hidden" }]];
    const meta = { targetTaskId: "t9", target_title: "Secret" };

    await redactHiddenActivityTargets([row("link_added", meta)], open("sp-1"));

    expect(meta).toEqual({ targetTaskId: "t9", target_title: "Secret" });
  });
});
