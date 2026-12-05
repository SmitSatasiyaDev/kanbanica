import { describe, expect, it } from "vitest";
import { agentServerName } from "./agent-server-name";

describe("agentServerName", () => {
  it("lowercases and joins words with a dash", () => {
    expect(agentServerName("Release Bot")).toBe("kanbanica-release-bot");
  });

  it("collapses runs of other characters into one dash", () => {
    expect(agentServerName("QA  /  triage_v2!")).toBe("kanbanica-qa-triage-v2");
  });

  it("trims leading and trailing dashes", () => {
    expect(agentServerName("  --Agent A--  ")).toBe("kanbanica-agent-a");
  });

  it("falls back to agent when nothing usable is left", () => {
    expect(agentServerName("???")).toBe("kanbanica-agent");
    expect(agentServerName("")).toBe("kanbanica-agent");
  });
});
