import { describe, expect, it } from "vitest";
import {
  epicChipLabel,
  epicFacetOptions,
  epicFullLabel,
  epicHiddenText,
  epicProgressPercent,
  epicProgressText,
  epicShowingText,
  hasEpicTasks,
} from "./epics-ui";

describe("epicChipLabel", () => {
  it("shows the number and a short title as is", () => {
    expect(epicChipLabel({ seqNumber: 12, title: "Checkout" })).toBe(
      "#12 Checkout"
    );
  });

  it("cuts a long title to 24 characters and ends with an ellipsis", () => {
    const title = "Rebuild the whole checkout flow for mobile";
    const label = epicChipLabel({ seqNumber: 3, title });
    expect(label).toBe("#3 Rebuild the whole checko…");
    expect(Array.from(label.slice(3, -1)).length).toBeLessThanOrEqual(24);
  });

  it("keeps a title of exactly 24 characters whole", () => {
    const title = "a".repeat(24);
    expect(epicChipLabel({ seqNumber: 1, title })).toBe(`#1 ${title}`);
  });

  it("never cuts a surrogate pair in half", () => {
    const title = "😀".repeat(30);
    const label = epicChipLabel({ seqNumber: 1, title });
    expect(label).toBe(`#1 ${"😀".repeat(24)}…`);
  });

  it("the full label keeps the whole title", () => {
    expect(epicFullLabel({ seqNumber: 3, title: "x".repeat(40) })).toBe(
      `#3 ${"x".repeat(40)}`
    );
  });
});

describe("epic progress text", () => {
  it("rounds the closed share to a whole percent", () => {
    expect(epicProgressPercent({ total: 8, closed: 3 })).toBe(38);
    expect(epicProgressPercent({ total: 3, closed: 3 })).toBe(100);
  });

  it("reads 0 for an epic with no visible cards and never passes 100", () => {
    expect(epicProgressPercent({ total: 0, closed: 0 })).toBe(0);
    expect(epicProgressPercent({ total: 2, closed: 5 })).toBe(100);
  });

  it("says closed over total, or that there are no tasks", () => {
    expect(epicProgressText({ total: 8, closed: 3 })).toBe("3 of 8 closed");
    expect(epicProgressText({ total: 0, closed: 0 })).toBe("No tasks yet");
  });

  it("an epic has tasks to list when it has members or hidden cards", () => {
    const none = { total: 0, closed: 0, hiddenCount: 0 };
    expect(hasEpicTasks({ epicProgress: none, epicMembers: [] })).toBe(false);
    expect(hasEpicTasks({ epicProgress: null, epicMembers: [] })).toBe(false);
    expect(hasEpicTasks({ epicProgress: none, epicMembers: [{}] })).toBe(true);
    expect(
      hasEpicTasks({
        epicProgress: { ...none, hiddenCount: 2 },
        epicMembers: [],
      })
    ).toBe(true);
  });

  it("names hidden cards only when there are some", () => {
    expect(epicHiddenText(0)).toBeNull();
    expect(epicHiddenText(1)).toBe("+1 in projects you can't open");
  });

  it("shows the cap line only when the list is cut", () => {
    expect(epicShowingText(200, 200)).toBeNull();
    expect(epicShowingText(200, 340)).toBe("Showing 200 of 340");
  });
});

describe("epicFacetOptions", () => {
  it("lists No epic first, then each epic once by number", () => {
    const options = epicFacetOptions([
      { epic: { id: "e2", seqNumber: 20, title: "Search" } },
      { epic: { id: "e1", seqNumber: 5, title: "Checkout" } },
      { epic: { id: "e2", seqNumber: 20, title: "Search" } },
      { epic: null },
      {},
    ]);
    expect(options).toEqual([
      { value: "none", label: "No epic" },
      { value: "e1", label: "#5 Checkout" },
      { value: "e2", label: "#20 Search" },
    ]);
  });

  it("offers only No epic when no card has an epic", () => {
    expect(epicFacetOptions([{ epic: null }])).toEqual([
      { value: "none", label: "No epic" },
    ]);
  });
});
