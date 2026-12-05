import { describe, expect, it } from "vitest";
import type { Actor } from "./actor";
import {
  actorAgentId,
  actorDisplayName,
  webActor,
  withActorSource,
} from "./actor";

const web = webActor({ user: { id: "u1", name: "Dana", email: "d@x.io" } });
const personal: Actor = { ...web, source: "mcp", tokenId: "t1" };
const agent: Actor = {
  ...personal,
  agent: {
    id: "ag1",
    name: "Release Bot",
    image: null,
    workspaceId: "w1",
    grants: { s1: "edit" },
  },
};

const session = {
  id: "s1",
  name: "Claude Code laptop · 3fa2",
  label: null,
  parentAgentId: null,
  hasWritten: false,
};
// A session on a personal token, and one on a named agent's token.
const personalSession: Actor = { ...personal, session };
const agentSession: Actor = {
  ...agent,
  session: { ...session, parentAgentId: "ag1" },
};

describe("actorDisplayName", () => {
  it("appends (agent) for agent actors", () => {
    expect(actorDisplayName(agent)).toBe("Release Bot (agent)");
  });

  it("actorDisplayName uses the session name and says whose agent it is", () => {
    expect(actorDisplayName(personalSession)).toBe(
      "Claude Code laptop · 3fa2 (agent for Dana)"
    );
    expect(actorDisplayName(agentSession)).toBe(
      "Claude Code laptop · 3fa2 (agent for Dana)"
    );
  });

  it("a session named like another person still names its owner", () => {
    // Anyone with a write token can pick the session name; the owner suffix is
    // what email, push and the digest show to tell them apart.
    const alice: Actor = {
      ...personal,
      session: { ...session, name: "Alice Smith" },
    };
    expect(actorDisplayName(alice)).toBe("Alice Smith (agent for Dana)");
  });

  it("a session whose owner has no name falls back to the owner's email", () => {
    expect(
      actorDisplayName({ ...personalSession, name: null, email: "d@x.io" })
    ).toBe("Claude Code laptop · 3fa2 (agent for d@x.io)");
  });

  it("falls back to the email for a human without a name", () => {
    expect(actorDisplayName({ ...web, name: null, email: "d@x.io" })).toBe(
      "d@x.io"
    );
  });

  it("uses the name for a human", () => {
    expect(actorDisplayName(web)).toBe("Dana");
  });
});

describe("withActorSource", () => {
  const meta = { from: "a" };

  it("leaves web meta unchanged", () => {
    expect(withActorSource(web, meta)).toEqual(meta);
  });

  it("adds source for a personal token", () => {
    expect(withActorSource(personal, meta)).toEqual({
      from: "a",
      source: "mcp",
    });
  });

  it("adds source and agentId for an agent", () => {
    expect(withActorSource(agent, meta)).toEqual({
      from: "a",
      source: "mcp",
      agentId: "ag1",
    });
  });

  it("withActorSource stamps a personal-token session", () => {
    expect(withActorSource(personalSession, meta)).toEqual({
      from: "a",
      source: "mcp",
      agentId: "s1",
    });
  });

  it("stamps the session, not the named agent, when both are set", () => {
    expect(withActorSource(agentSession, meta)).toEqual({
      from: "a",
      source: "mcp",
      agentId: "s1",
    });
  });

  it("web meta stays byte-identical", () => {
    expect(JSON.stringify(withActorSource(web, meta))).toBe('{"from":"a"}');
    expect(withActorSource(web, meta)).toBe(meta);
  });
});

describe("actorAgentId", () => {
  it("is undefined for web and personal-token actors", () => {
    expect(actorAgentId(web)).toBeUndefined();
    expect(actorAgentId(personal)).toBeUndefined();
  });

  it("is the agent id for an agent actor", () => {
    expect(actorAgentId(agent)).toBe("ag1");
  });

  it("actorAgentId prefers the session", () => {
    expect(actorAgentId(agentSession)).toBe("s1");
    expect(actorAgentId(personalSession)).toBe("s1");
    expect(actorAgentId(web)).toBeUndefined();
  });
});
