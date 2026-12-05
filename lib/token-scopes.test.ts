import { describe, expect, it } from "vitest";
import {
  parseTokenScope,
  SCOPE_ERROR,
  scopeAllows,
  TOKEN_SCOPE_HELP,
  TOKEN_SCOPE_LABELS,
  TOKEN_SCOPES,
} from "./token-scopes";

describe("token scopes", () => {
  it("lists the ladder from the weakest to the strongest", () => {
    expect([...TOKEN_SCOPES]).toEqual(["read", "comment", "tasks", "write"]);
  });

  it("scopeAllows follows read < comment < tasks < write", () => {
    for (const [haveIndex, have] of TOKEN_SCOPES.entries()) {
      for (const [needIndex, need] of TOKEN_SCOPES.entries()) {
        expect(scopeAllows(have, need), `${have} vs ${need}`).toBe(
          haveIndex >= needIndex
        );
      }
    }
  });

  it("parseTokenScope maps unknown, null and admin to read", () => {
    expect(parseTokenScope("admin")).toBe("read");
    expect(parseTokenScope(null)).toBe("read");
    expect(parseTokenScope(undefined)).toBe("read");
    expect(parseTokenScope("")).toBe("read");
    expect(parseTokenScope("WRITE")).toBe("read");
    expect(parseTokenScope(3)).toBe("read");
  });

  it("parseTokenScope keeps the four known values", () => {
    for (const scope of TOKEN_SCOPES) {
      expect(parseTokenScope(scope)).toBe(scope);
    }
  });

  it("has a label and a help line for every scope", () => {
    expect(TOKEN_SCOPE_LABELS).toEqual({
      read: "Read only",
      comment: "Read and comment",
      tasks: "Read and edit tasks",
      write: "Full access",
    });
    expect(TOKEN_SCOPE_HELP).toEqual({
      read: "See workspaces, projects, tasks, comments and files. Changes nothing.",
      comment:
        "Also post comments (including screenshots on its comments), mark its own notifications read and name its agent session.",
      tasks:
        "Also create and change tasks: status, assignees, tags, links, custom fields, files and archive.",
      write: "Also create projects and lists and manage statuses.",
    });
  });

  it("has the fixed scope refusal text", () => {
    expect(SCOPE_ERROR).toBe("This token's scope doesn't allow this tool.");
  });
});
