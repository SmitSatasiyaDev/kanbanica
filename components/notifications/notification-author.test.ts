import { describe, expect, it } from "vitest";
import { notificationTitle } from "./notification-author";

const base = { actorImage: null, actorName: "Olivia Owner" };
const agent = { ...base, actorAgentId: "ag1", actorAgentName: "Agent A" };

describe("notificationTitle", () => {
  it("drops the (agent) suffix when the row shows the badge", () => {
    expect(
      notificationTitle(agent, 'Agent A (agent) commented on "Task"')
    ).toBe('Agent A commented on "Task"');
  });

  it("drops the (agent for <owner>) suffix of a session title when the row shows the badge", () => {
    const session = { ...agent, actorAgentName: "Claude Code laptop · 3fa2" };
    expect(
      notificationTitle(
        session,
        'Claude Code laptop · 3fa2 (agent for Olivia Owner) commented on "Task"'
      )
    ).toBe('Claude Code laptop · 3fa2 commented on "Task"');
  });

  it("drops it when the owner is named by email, or has parentheses in the name", () => {
    const session = { ...agent, actorAgentName: "Fix bot" };
    expect(
      notificationTitle(session, 'Fix bot (agent for o@x.io) closed "Task"')
    ).toBe('Fix bot closed "Task"');
    expect(
      notificationTitle(
        { ...session, actorName: "Olivia (Admin)" },
        'Fix bot (agent for Olivia (Admin)) closed "Task"'
      )
    ).toBe('Fix bot closed "Task"');
  });

  it("only cuts a leading (agent for ...) prefix of this agent's name", () => {
    const session = { ...agent, actorAgentName: "Fix bot" };
    expect(
      notificationTitle(
        session,
        'Other bot (agent for Olivia Owner) did "Task"'
      )
    ).toBe('Other bot (agent for Olivia Owner) did "Task"');
    expect(
      notificationTitle(
        session,
        "Fix bot (agent for Olivia Owner) mentioned Fix bot (agent for Olivia Owner)"
      )
    ).toBe("Fix bot mentioned Fix bot (agent for Olivia Owner)");
  });

  it("leaves a human notification alone", () => {
    expect(notificationTitle(base, 'Olivia Owner commented on "Task"')).toBe(
      'Olivia Owner commented on "Task"'
    );
  });

  it("leaves a title that does not start with the agent prefix alone", () => {
    expect(notificationTitle(agent, "Task due soon")).toBe("Task due soon");
    expect(notificationTitle(agent, "Someone (agent) did it")).toBe(
      "Someone (agent) did it"
    );
  });

  it("only cuts the leading prefix", () => {
    expect(
      notificationTitle(agent, "Agent A (agent) mentioned Agent A (agent)")
    ).toBe("Agent A mentioned Agent A (agent)");
  });
});
