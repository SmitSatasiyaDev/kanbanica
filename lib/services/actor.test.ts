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

describe("actorDisplayName", () => {
  it("appends (agent) for agent actors", () => {
    expect(actorDisplayName(agent)).toBe("Release Bot (agent)");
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
});

describe("actorAgentId", () => {
  it("is undefined for web and personal-token actors", () => {
    expect(actorAgentId(web)).toBeUndefined();
    expect(actorAgentId(personal)).toBeUndefined();
  });

  it("is the agent id for an agent actor", () => {
    expect(actorAgentId(agent)).toBe("ag1");
  });
});
