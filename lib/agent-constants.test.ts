import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AGENT_GRANT_LEVELS,
  AGENT_NAME_MAX_LENGTH,
  MAX_AGENTS_PER_WORKSPACE,
} from "@/lib/agent-constants";

describe("agent constants", () => {
  it("holds the documented limits and grant levels", () => {
    expect(MAX_AGENTS_PER_WORKSPACE).toBe(25);
    expect(AGENT_NAME_MAX_LENGTH).toBe(60);
    expect([...AGENT_GRANT_LEVELS]).toEqual(["view", "edit", "full_access"]);
  });

  it("imports nothing, so a client component can use it without the database", () => {
    const source = readFileSync("lib/agent-constants.ts", "utf8");
    expect(source).not.toMatch(/^\s*import\s/mu);
    expect(source).not.toMatch(/\brequire\(/u);
  });
});
