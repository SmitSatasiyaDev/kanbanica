import { describe, expect, it } from "vitest";
import { toAgentChips } from "./agent-chips";

describe("toAgentChips", () => {
  it("is empty without agents", () => {
    expect(toAgentChips(undefined)).toEqual([]);
    expect(toAgentChips([])).toEqual([]);
  });

  it("keeps only what a chip reads, so no Date crosses to the client", () => {
    const view = {
      agentId: "s1",
      name: "Session 1",
      ended: false,
      working: {
        live: true,
        since: new Date("2026-12-05T12:00:00Z"),
        note: "Fixing tests",
      },
      ownerName: "Dana",
    };
    expect(toAgentChips([view])).toEqual([
      {
        agentId: "s1",
        name: "Session 1",
        ended: false,
        working: { live: true },
      },
    ]);
  });

  it("keeps an idle agent and an ended one", () => {
    expect(
      toAgentChips([
        { agentId: "a", name: "A", ended: false, working: null },
        { agentId: "b", name: "B", ended: true, working: { live: false } },
      ])
    ).toEqual([
      { agentId: "a", name: "A", ended: false, working: null },
      { agentId: "b", name: "B", ended: true, working: { live: false } },
    ]);
  });
});
