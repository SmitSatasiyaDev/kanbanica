import { describe, expect, it } from "vitest";
import type {
  OverviewOwner,
  OverviewWorking,
} from "@/lib/services/agents-overview";
import type { AgentTaskRowData } from "./agents-model";
import { filterByOwner, groupByOwner, ownerGroupTitle } from "./agents-model";

const me: OverviewOwner = {
  userId: "u-me",
  name: "Olivia",
  image: null,
  isMe: true,
};
const mia: OverviewOwner = {
  userId: "u-mia",
  name: "Mia",
  image: null,
  isMe: false,
};
const gone: OverviewOwner = {
  userId: "u-gone",
  name: null,
  image: null,
  isMe: false,
};

function working(taskId: string, ownerUserId: string): AgentTaskRowData {
  const row = {
    taskId,
    ownerUserId,
    agentId: `ag-${taskId}`,
  } as unknown as OverviewWorking;
  return { kind: "working", row };
}

describe("ownerGroupTitle", () => {
  it("says Your agents for the viewer", () => {
    expect(ownerGroupTitle(me)).toBe("Your agents");
  });

  it("uses the owner's name", () => {
    expect(ownerGroupTitle(mia)).toBe("Mia's agents");
  });

  it("falls back to Deleted User for a missing name", () => {
    expect(ownerGroupTitle(gone)).toBe("Deleted User's agents");
  });
});

describe("groupByOwner", () => {
  it("groups rows by owner in the order owners are listed", () => {
    const rows = [
      working("t1", "u-mia"),
      working("t2", "u-me"),
      working("t3", "u-mia"),
    ];
    const groups = groupByOwner([me, mia], rows);
    expect(groups.map((g) => g.owner.userId)).toEqual(["u-me", "u-mia"]);
    expect(groups[1].rows.map((r) => r.row.taskId)).toEqual(["t1", "t3"]);
  });

  it("skips owners with no rows", () => {
    const groups = groupByOwner([me, mia, gone], [working("t1", "u-mia")]);
    expect(groups.map((g) => g.owner.userId)).toEqual(["u-mia"]);
  });

  it("keeps rows of an owner the overview did not list, last", () => {
    const groups = groupByOwner(
      [me],
      [working("t1", "u-x"), working("t2", "u-me")]
    );
    expect(groups.map((g) => g.owner.userId)).toEqual(["u-me", "u-x"]);
    expect(groups[1].owner.name).toBeNull();
    expect(groups[1].owner.isMe).toBe(false);
  });

  it("returns no groups for no rows", () => {
    expect(groupByOwner([me, mia], [])).toEqual([]);
  });
});

describe("filterByOwner", () => {
  const rows = [
    { ownerUserId: "u-me", id: 1 },
    { ownerUserId: "u-mia", id: 2 },
    { ownerUserId: "u-me", id: 3 },
  ];

  it("Everyone keeps every row", () => {
    expect(filterByOwner(rows, "everyone", "u-me")).toBe(rows);
  });

  it("Only mine keeps the viewer's rows", () => {
    expect(filterByOwner(rows, "mine", "u-me").map((r) => r.id)).toEqual([
      1, 3,
    ]);
  });

  it("Only mine keeps nothing when the viewer has no owner entry", () => {
    expect(filterByOwner(rows, "mine", null)).toEqual([]);
  });

  it("Only mine keeps a task my agent shares with another owner's agent, grouped under me", () => {
    // The colleague's agent leads the task, so `ownerUserId` is theirs.
    const shared = [
      { ownerUserId: "u-mia", ownerUserIds: ["u-mia", "u-me"], id: 1 },
      { ownerUserId: "u-mia", ownerUserIds: ["u-mia"], id: 2 },
      { ownerUserId: "u-me", ownerUserIds: ["u-me"], id: 3 },
    ];
    const mine = filterByOwner(shared, "mine", "u-me");
    expect(mine.map((r) => [r.id, r.ownerUserId])).toEqual([
      [1, "u-me"],
      [3, "u-me"],
    ]);
    // The data is not changed in place.
    expect(shared[0].ownerUserId).toBe("u-mia");
  });

  it("Everyone leaves a shared task under its lead owner", () => {
    const shared = [
      { ownerUserId: "u-mia", ownerUserIds: ["u-mia", "u-me"], id: 1 },
    ];
    expect(filterByOwner(shared, "everyone", "u-me")[0].ownerUserId).toBe(
      "u-mia"
    );
  });
});
