import { describe, expect, it } from "vitest";
import type { AuthorFilter } from "./author";
import {
  authorDisplay,
  authorTypeOf,
  matchesAuthorFilter,
  normalizeAgentFields,
} from "./author";

const noAgent = { agentId: null, agentName: null, agentImage: null };

describe("authorDisplay", () => {
  it("shows a human by name", () => {
    expect(
      authorDisplay({
        ...noAgent,
        userName: "Dana",
        userEmail: "d@x.io",
        userImage: "avatars/u1/a.webp",
      })
    ).toEqual({
      type: "human",
      name: "Dana",
      image: "avatars/u1/a.webp",
      onBehalfOf: null,
      via: null,
    });
  });

  it("falls back to the email, then Deleted User, for a human", () => {
    expect(
      authorDisplay({
        ...noAgent,
        userName: null,
        userEmail: "d@x.io",
        userImage: null,
      }).name
    ).toBe("d@x.io");
    expect(
      authorDisplay({ ...noAgent, userName: null, userImage: null })
    ).toEqual({
      type: "human",
      name: "Deleted User",
      image: null,
      onBehalfOf: null,
      via: null,
    });
  });

  it("shows an agent with its image and the owner as onBehalfOf", () => {
    expect(
      authorDisplay({
        agentId: "ag1",
        agentName: "Release Bot",
        agentImage: "avatars/agents/ag1/a.webp",
        userName: "Dana",
        userImage: "avatars/u1/a.webp",
      })
    ).toEqual({
      type: "agent",
      name: "Release Bot",
      image: "avatars/agents/ag1/a.webp",
      onBehalfOf: "Dana",
      via: null,
    });
  });

  it("shows a deleted agent as Deleted agent with no image, never as the owner", () => {
    expect(
      authorDisplay({
        agentId: "ag1",
        agentName: null,
        agentImage: "avatars/agents/ag1/a.webp",
        userName: "Dana",
        userImage: "avatars/u1/a.webp",
      })
    ).toEqual({
      type: "agent",
      name: "Deleted agent",
      image: null,
      onBehalfOf: "Dana",
      via: null,
    });
  });

  describe("via", () => {
    const session = {
      agentId: "s1",
      agentName: "Claude Code laptop · 3fa2",
      agentImage: null,
      userName: "Dana",
      userImage: null,
    };

    it("is the parent agent's name for a session of a named agent", () => {
      expect(
        authorDisplay({
          ...session,
          agentParentId: "ag1",
          agentParentName: "Release Bot",
        }).via
      ).toBe("Release Bot");
    });

    it("is Deleted agent when the parent id is set but its row is gone", () => {
      expect(
        authorDisplay({
          ...session,
          agentParentId: "ag1",
          agentParentName: null,
        }).via
      ).toBe("Deleted agent");
    });

    it("is null without a parent agent", () => {
      expect(authorDisplay(session).via).toBeNull();
      expect(
        authorDisplay({
          ...session,
          agentParentId: null,
          agentParentName: "Stale",
        }).via
      ).toBeNull();
    });

    it("is null for a human even with parent fields set", () => {
      expect(
        authorDisplay({
          ...noAgent,
          userName: "Dana",
          userImage: null,
          agentParentId: "ag1",
          agentParentName: "Release Bot",
        }).via
      ).toBeNull();
    });
  });

  it("shows onBehalfOf as Deleted User when the owner is gone", () => {
    expect(
      authorDisplay({
        agentId: "ag1",
        agentName: "Release Bot",
        agentImage: null,
        userName: null,
        userImage: null,
      }).onBehalfOf
    ).toBe("Deleted User");
  });
});

describe("normalizeAgentFields", () => {
  it("nulls everything when there is no agent id", () => {
    expect(
      normalizeAgentFields({ agentId: null, agentName: "x", agentImage: "y" })
    ).toEqual(noAgent);
  });

  it("keeps a live agent as is", () => {
    const f = { agentId: "ag1", agentName: "Bot", agentImage: "k" };
    expect(normalizeAgentFields(f)).toEqual(f);
  });

  it("maps a missing agent row to Deleted agent", () => {
    expect(
      normalizeAgentFields({ agentId: "ag1", agentName: null, agentImage: "k" })
    ).toEqual({ agentId: "ag1", agentName: "Deleted agent", agentImage: null });
  });
});

describe("authorTypeOf / matchesAuthorFilter", () => {
  it("derives the type from the agent id", () => {
    expect(authorTypeOf(null)).toBe("human");
    expect(authorTypeOf(undefined)).toBe("human");
    expect(authorTypeOf("ag1")).toBe("agent");
  });

  it.each<[AuthorFilter, string | null, boolean]>([
    ["all", null, true],
    ["all", "ag1", true],
    ["human", null, true],
    ["human", "ag1", false],
    ["agent", null, false],
    ["agent", "ag1", true],
  ])("filter %s with agentId %s is %s", (filter, id, expected) => {
    expect(matchesAuthorFilter(id, filter)).toBe(expected);
  });
});
