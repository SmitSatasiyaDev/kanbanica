import { describe, expect, it } from "vitest";
import {
  agentInitials,
  isAgentLive,
  splitBubbles,
  toAgentChips,
} from "./agent-chips";
import { WORK_LIVE_MS } from "./agent-limits";

describe("toAgentChips", () => {
  it("is empty without agents", () => {
    expect(toAgentChips(undefined)).toEqual([]);
    expect(toAgentChips([])).toEqual([]);
  });

  it("keeps only what a chip reads, with the claim time as an ISO string", () => {
    const view = {
      agentId: "s1",
      name: "Session 1",
      ended: false,
      working: {
        live: true,
        since: new Date("2026-12-05T12:00:00Z"),
        lastSeenAt: new Date("2026-12-05T12:10:00Z"),
        note: "Fixing tests",
      },
      ownerName: "Dana",
    };
    expect(toAgentChips([view])).toEqual([
      {
        agentId: "s1",
        name: "Session 1",
        ended: false,
        working: { lastSeenAt: "2026-12-05T12:10:00.000Z" },
      },
    ]);
  });

  it("keeps an idle agent and an ended one", () => {
    expect(
      toAgentChips([
        { agentId: "a", name: "A", ended: false, working: null },
        {
          agentId: "b",
          name: "B",
          ended: true,
          working: { lastSeenAt: "2026-12-05T12:00:00.000Z" },
        },
      ])
    ).toEqual([
      { agentId: "a", name: "A", ended: false, working: null },
      {
        agentId: "b",
        name: "B",
        ended: true,
        working: { lastSeenAt: "2026-12-05T12:00:00.000Z" },
      },
    ]);
  });
});

describe("isAgentLive", () => {
  const seen = new Date("2026-12-05T12:00:00.000Z");
  const agent = { ended: false, working: { lastSeenAt: seen } };

  it("is live while the claim was seen inside the window", () => {
    expect(isAgentLive(agent, seen.getTime() + 60_000)).toBe(true);
  });

  it("is live at exactly the window and not a millisecond later", () => {
    expect(isAgentLive(agent, seen.getTime() + WORK_LIVE_MS)).toBe(true);
    expect(isAgentLive(agent, seen.getTime() + WORK_LIVE_MS + 1)).toBe(false);
  });

  it("lapses on its own while a page stays open", () => {
    const opened = seen.getTime() + 10 * 60_000;
    expect(isAgentLive(agent, opened)).toBe(true);
    expect(isAgentLive(agent, opened + 3 * 60 * 60_000)).toBe(false);
  });

  it("is not live without a claim or when the session ended", () => {
    expect(isAgentLive({ ended: false, working: null }, seen.getTime())).toBe(
      false
    );
    expect(isAgentLive({ ...agent, ended: true }, seen.getTime())).toBe(false);
  });

  it("is not live when the claim was never seen, like the server", () => {
    expect(
      isAgentLive({ ended: false, working: { lastSeenAt: null } }, 0)
    ).toBe(false);
    expect(
      toAgentChips([
        {
          agentId: "a",
          name: "A",
          ended: false,
          working: { lastSeenAt: null },
        },
      ])
    ).toEqual([
      { agentId: "a", name: "A", ended: false, working: { lastSeenAt: null } },
    ]);
  });

  it("reads an ISO string and rejects a bad date", () => {
    expect(
      isAgentLive(
        { ended: false, working: { lastSeenAt: seen.toISOString() } },
        seen.getTime()
      )
    ).toBe(true);
    expect(
      isAgentLive({ ended: false, working: { lastSeenAt: "nope" } }, 0)
    ).toBe(false);
  });
});

describe("agentInitials", () => {
  it("keeps the usual initials when names do not collide", () => {
    expect(agentInitials(["Release bot", "Codex session"])).toEqual([
      "RB",
      "CS",
    ]);
  });

  it("tells sessions with a shared prefix apart by their last word", () => {
    expect(agentInitials(["Claude Code (api)", "Claude Code (docs)"])).toEqual([
      "CA",
      "CD",
    ]);
  });

  it("leaves a name that does not collide alone beside a colliding pair", () => {
    expect(
      agentInitials(["Claude Code (api)", "Release bot", "Claude Code (docs)"])
    ).toEqual(["CA", "RB", "CD"]);
  });

  it("numbers names that still collide", () => {
    expect(agentInitials(["Claude Code (api)", "Claude Code (api)"])).toEqual([
      "CA",
      "C2",
    ]);
  });
});

describe("splitBubbles", () => {
  const cell = { maxTotal: 4, maxAgents: 2, maxPeopleAlone: 3 };

  it("keeps the old people limit when there are no agents", () => {
    expect(splitBubbles(5, 0, cell)).toEqual({
      people: 3,
      agents: 0,
      hidden: 2,
    });
    expect(splitBubbles(0, 0, cell)).toEqual({
      people: 0,
      agents: 0,
      hidden: 0,
    });
  });

  it("shares one budget, with one count for everything left out", () => {
    expect(splitBubbles(3, 3, cell)).toEqual({
      people: 2,
      agents: 2,
      hidden: 2,
    });
  });

  it("never draws more than the budget", () => {
    for (let p = 0; p <= 6; p += 1) {
      for (let a = 1; a <= 6; a += 1) {
        const r = splitBubbles(p, a, cell);
        expect(r.people + r.agents).toBeLessThanOrEqual(cell.maxTotal);
        expect(r.people + r.agents + r.hidden).toBe(p + a);
      }
    }
  });

  it("lets agents fill a cell with few people", () => {
    expect(splitBubbles(1, 2, cell)).toEqual({
      people: 1,
      agents: 2,
      hidden: 0,
    });
    expect(splitBubbles(0, 3, cell)).toEqual({
      people: 0,
      agents: 2,
      hidden: 1,
    });
  });
});
