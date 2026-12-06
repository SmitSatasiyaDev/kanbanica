import { describe, expect, it } from "vitest";
import { isOrbitNavActive, ORBIT_NAV } from "./orbit-nav";

describe("isOrbitNavActive", () => {
  it("overview is active only on /orbit", () => {
    expect(isOrbitNavActive("/orbit/users", "/orbit")).toBe(false);
    expect(isOrbitNavActive("/orbit", "/orbit")).toBe(true);
  });

  it("items match on a segment boundary", () => {
    expect(isOrbitNavActive("/orbit/users/abc", "/orbit/users")).toBe(true);
    expect(isOrbitNavActive("/orbit/users", "/orbit/users")).toBe(true);
    expect(isOrbitNavActive("/orbit/usersx", "/orbit/users")).toBe(false);
  });

  it("a nested settings page keeps Settings active", () => {
    expect(isOrbitNavActive("/orbit/settings/github", "/orbit/settings")).toBe(
      true
    );
  });
});

describe("ORBIT_NAV", () => {
  const items = ORBIT_NAV.flatMap((group) => group.items);

  it("the nav lists exactly the Ruling 13 items in order", () => {
    expect(items.map((item) => item.label)).toEqual([
      "Overview",
      "Users",
      "Workspaces",
      "Tickets",
      "Help center",
      "Analytics",
      "Audit log",
      "Email",
      "Queues",
      "Integrations",
      "Settings",
    ]);
    expect(ORBIT_NAV.map((group) => group.label)).toEqual([
      null,
      "People",
      "Support",
      "Insights",
      "System",
    ]);
  });

  it("maps each item to its Orbit route", () => {
    expect(items.map((item) => item.href)).toEqual([
      "/orbit",
      "/orbit/users",
      "/orbit/workspaces",
      "/orbit/tickets",
      "/orbit/help-center",
      "/orbit/analytics",
      "/orbit/audit-log",
      "/orbit/email",
      "/orbit/queues",
      "/orbit/integrations",
      "/orbit/settings",
    ]);
  });

  it("hrefs are unique", () => {
    const hrefs = items.map((item) => item.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("the first group is unlabeled and holds only Overview", () => {
    expect(ORBIT_NAV[0].label).toBeNull();
    expect(ORBIT_NAV[0].items.map((item) => item.label)).toEqual(["Overview"]);
  });
});
