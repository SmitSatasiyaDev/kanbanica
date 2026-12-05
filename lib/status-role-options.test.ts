import { describe, expect, it } from "vitest";
import {
  NO_ROLE_VALUE,
  roleClearsOnSave,
  roleFromValue,
  roleOptionsForType,
  roleToSend,
  roleValue,
  shownRole,
} from "@/lib/status-role-options";

describe("status role options", () => {
  it("lists only the roles that fit the type, in role order", () => {
    expect(roleOptionsForType("OPEN")).toEqual(["backlog", "todo", "on_hold"]);
    expect(roleOptionsForType("ACTIVE")).toEqual([
      "in_progress",
      "in_review",
      "waiting_on_owner",
      "blocked",
    ]);
    expect(roleOptionsForType("CLOSED")).toEqual(["done", "cancelled"]);
  });

  it("maps None to a select value and back", () => {
    expect(roleValue(null)).toBe(NO_ROLE_VALUE);
    expect(roleValue("todo")).toBe("todo");
    expect(roleFromValue(NO_ROLE_VALUE)).toBeNull();
    expect(roleFromValue("blocked")).toBe("blocked");
  });

  describe("shownRole", () => {
    it("keeps the loaded role when it fits the type", () => {
      expect(shownRole(undefined, "todo", "OPEN")).toBe("todo");
    });

    it("shows None when the loaded role does not fit the edited type", () => {
      expect(shownRole(undefined, "todo", "ACTIVE")).toBeNull();
    });

    it("shows the picked role over the loaded one", () => {
      expect(shownRole("backlog", "todo", "OPEN")).toBe("backlog");
      expect(shownRole(null, "todo", "OPEN")).toBeNull();
    });

    it("shows None for a picked role that no longer fits and no saved role", () => {
      expect(shownRole("backlog", null, "CLOSED")).toBeNull();
    });

    it("falls back to the saved role when a stale pick no longer fits but the saved role does", () => {
      expect(shownRole("backlog", "done", "CLOSED")).toBe("done");
    });

    it("shows None when neither the pick nor the saved role fits", () => {
      expect(shownRole("backlog", "todo", "CLOSED")).toBeNull();
    });
  });

  describe("roleClearsOnSave", () => {
    it("is true when the untouched saved role does not fit the edited type", () => {
      expect(roleClearsOnSave(undefined, "todo", "ACTIVE")).toBe(true);
    });

    it("is false when the saved role fits, or there is none", () => {
      expect(roleClearsOnSave(undefined, "todo", "OPEN")).toBe(false);
      expect(roleClearsOnSave(undefined, null, "ACTIVE")).toBe(false);
    });

    it("is false after an explicit None or a pick that fits", () => {
      expect(roleClearsOnSave(null, "todo", "ACTIVE")).toBe(false);
      expect(roleClearsOnSave("blocked", "todo", "ACTIVE")).toBe(false);
    });

    it("is true when a stale pick is ignored and the saved role does not fit", () => {
      expect(roleClearsOnSave("backlog", "todo", "CLOSED")).toBe(true);
    });
  });

  // Saved role done on a CLOSED status; the user changes the type to OPEN,
  // picks Backlog, then changes the type back to CLOSED.
  it("keeps the saved role, with no clear hint and no role in the save, after a type round trip", () => {
    const saved = "done" as const;
    const picked = "backlog" as const;
    expect(shownRole(picked, saved, "CLOSED")).toBe("done");
    expect(roleClearsOnSave(picked, saved, "CLOSED")).toBe(false);
    expect("role" in roleToSend(picked, "CLOSED")).toBe(false);
  });

  describe("roleToSend", () => {
    it("omits the role until the user picks one, so a type change clears it on the server", () => {
      expect("role" in roleToSend(undefined, "ACTIVE")).toBe(false);
    });

    it("sends an explicit None", () => {
      expect(roleToSend(null, "OPEN")).toEqual({ role: null });
    });

    it("sends a picked role that fits the type", () => {
      expect(roleToSend("on_hold", "OPEN")).toEqual({ role: "on_hold" });
    });

    it("omits a picked role that no longer fits the type", () => {
      expect("role" in roleToSend("on_hold", "CLOSED")).toBe(false);
    });
  });
});
