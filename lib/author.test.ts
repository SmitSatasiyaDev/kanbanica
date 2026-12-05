import { describe, expect, it } from "vitest";
import type { AuthorFilter } from "./author";
import {
  agentByline,
  authorDisplay,
  authorTypeOf,
  commentMarkers,
  isSystemActorId,
  matchesAuthorFilter,
  normalizeAgentFields,
  reporterDisplay,
  SYSTEM_ACTORS,
  withVia,
} from "./author";

const noAgent = { agentId: null, agentName: null, agentImage: null };

describe("system actors", () => {
  it("system:github displays as GitHub with type system", () => {
    expect(
      authorDisplay({
        ...noAgent,
        userId: "system:github",
        userName: null,
        userImage: null,
      })
    ).toEqual({
      type: "system",
      name: "GitHub",
      image: null,
      onBehalfOf: null,
      via: null,
    });
    expect(SYSTEM_ACTORS["system:github"]).toEqual({ name: "GitHub" });
  });

  it("only ids in the registry are system actors", () => {
    expect(isSystemActorId("system:github")).toBe(true);
    expect(isSystemActorId("system:other")).toBe(false);
    expect(isSystemActorId("user-1")).toBe(false);
    expect(isSystemActorId(null)).toBe(false);
    expect(isSystemActorId(undefined)).toBe(false);
  });

  it("a person with a user id still reads as human", () => {
    expect(
      authorDisplay({
        ...noAgent,
        userId: "user-1",
        userName: "Ada",
        userImage: null,
      })
    ).toMatchObject({ type: "human", name: "Ada" });
  });

  it("a row with no user join shows GitHub, never Deleted User", () => {
    const display = authorDisplay({
      ...noAgent,
      userId: "system:github",
      userName: null,
      userEmail: null,
      userImage: null,
    });
    expect(display.name).toBe("GitHub");
  });

  it("derives type system from the user id", () => {
    expect(authorTypeOf(null, "system:github")).toBe("system");
    expect(authorTypeOf(null, "user-1")).toBe("human");
  });

  it("the people and agents filters exclude system rows", () => {
    expect(matchesAuthorFilter(null, "human", "system:github")).toBe(false);
    expect(matchesAuthorFilter(null, "agent", "system:github")).toBe(false);
    expect(matchesAuthorFilter(null, "all", "system:github")).toBe(true);
    expect(matchesAuthorFilter(null, "human", "user-1")).toBe(true);
  });
});

describe("reporterDisplay", () => {
  const sessionReporter = {
    id: "s1",
    name: "Claude Code laptop · 3fa2",
    image: null,
    via: "Release Bot",
    ownerName: "Dana",
  };

  it("a task created by a session of a named agent reads via the agent, for the owner", () => {
    const display = reporterDisplay(sessionReporter, null);
    expect(display).toMatchObject({
      type: "agent",
      name: "Claude Code laptop · 3fa2",
      onBehalfOf: "Dana",
      via: "Release Bot",
    });
    expect(agentByline(display)).toBe("via Release Bot · for Dana");
  });

  it("falls back to the member's name when the server sent no owner name", () => {
    expect(
      reporterDisplay({ ...sessionReporter, via: null, ownerName: null }, "Eli")
        .onBehalfOf
    ).toBe("Eli");
  });

  it("a person reporter keeps their member name, and Unknown when they left", () => {
    expect(reporterDisplay(null, "Eli")).toMatchObject({
      type: "human",
      name: "Eli",
    });
    expect(reporterDisplay(null, null)).toMatchObject({
      type: "human",
      name: "Unknown",
    });
    expect(reporterDisplay(undefined, null).name).toBe("Unknown");
  });
});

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

  it("falls back to the owner's email before Deleted User", () => {
    expect(
      authorDisplay({
        agentId: "ag1",
        agentName: "Release Bot",
        agentImage: null,
        userName: null,
        userEmail: "dana@example.com",
        userImage: null,
      }).onBehalfOf
    ).toBe("dana@example.com");
  });

  it("prefers the owner's name over the email", () => {
    expect(
      authorDisplay({
        agentId: "ag1",
        agentName: "Release Bot",
        agentImage: null,
        userName: "Dana",
        userEmail: "dana@example.com",
        userImage: null,
      }).onBehalfOf
    ).toBe("Dana");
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

describe("agentByline", () => {
  it("reads 'via <agent> · for <owner>' for a session under a named agent", () => {
    expect(agentByline({ via: "Release bot", onBehalfOf: "Dana" })).toBe(
      "via Release bot · for Dana"
    );
  });

  it("reads 'for <owner>' without a parent agent", () => {
    expect(agentByline({ via: null, onBehalfOf: "Dana" })).toBe("for Dana");
  });

  it("is null for a person", () => {
    expect(agentByline({ via: null, onBehalfOf: null })).toBeNull();
  });
});

describe("withVia", () => {
  const agentAuthor = authorDisplay({
    agentId: "s1",
    agentName: "Session 1",
    agentImage: null,
    userName: "Dana",
    userImage: null,
  });
  const human = authorDisplay({
    ...noAgent,
    userName: "Dana",
    userImage: null,
  });

  it("sets via on an agent author", () => {
    expect(withVia(agentAuthor, "Release bot").via).toBe("Release bot");
  });

  it("keeps an agent author without a via as is", () => {
    expect(withVia(agentAuthor, null)).toBe(agentAuthor);
    expect(withVia(agentAuthor, undefined)).toBe(agentAuthor);
  });

  it("never gives a person a via", () => {
    expect(withVia(human, "Release bot")).toBe(human);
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

describe("commentMarkers", () => {
  const session = { userId: "owner", agentId: "sess-1" };

  it("an agent's own comment is isMe only", () => {
    expect(
      commentMarkers({ authorId: "owner", agentId: "sess-1" }, session)
    ).toEqual({ isMe: true, isOwner: false, sameOwner: false });
  });

  it("the owner's human comment is isOwner for an agent viewer", () => {
    expect(
      commentMarkers({ authorId: "owner", agentId: null }, session)
    ).toEqual({ isMe: false, isOwner: true, sameOwner: false });
  });

  it("a sibling session's comment is sameOwner", () => {
    expect(
      commentMarkers({ authorId: "owner", agentId: "sess-2" }, session)
    ).toEqual({ isMe: false, isOwner: false, sameOwner: true });
  });

  it("another person's comment has all three false", () => {
    const none = { isMe: false, isOwner: false, sameOwner: false };
    expect(
      commentMarkers({ authorId: "other", agentId: null }, session)
    ).toEqual(none);
    expect(
      commentMarkers({ authorId: "other", agentId: "sess-9" }, session)
    ).toEqual(none);
  });

  it("a viewer without agent identity: own human comment isMe, own agent comments sameOwner", () => {
    const viewer = { userId: "owner", agentId: null };
    expect(
      commentMarkers({ authorId: "owner", agentId: null }, viewer)
    ).toEqual({ isMe: true, isOwner: false, sameOwner: false });
    expect(
      commentMarkers({ authorId: "owner", agentId: "sess-1" }, viewer)
    ).toEqual({ isMe: false, isOwner: false, sameOwner: true });
    expect(
      commentMarkers({ authorId: "other", agentId: null }, viewer)
    ).toEqual({ isMe: false, isOwner: false, sameOwner: false });
  });
});
