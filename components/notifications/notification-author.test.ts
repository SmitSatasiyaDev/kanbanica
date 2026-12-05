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
