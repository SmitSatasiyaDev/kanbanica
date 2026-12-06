import { describe, expect, it } from "vitest";
import {
  ORBIT_USERS_PAGE_SIZE,
  orbitUsersHref,
  parseOrbitUserListParams,
} from "@/lib/orbit/user-list-params";

describe("parseOrbitUserListParams", () => {
  it("defaults", () => {
    expect(parseOrbitUserListParams({})).toEqual({
      page: 1,
      q: "",
      status: "all",
    });
  });

  it("reads valid values", () => {
    expect(
      parseOrbitUserListParams({ page: "3", q: "ann", status: "banned" })
    ).toEqual({ page: 3, q: "ann", status: "banned" });
    expect(parseOrbitUserListParams({ status: "active" }).status).toBe(
      "active"
    );
  });

  it("trims q and caps it at 100", () => {
    expect(parseOrbitUserListParams({ q: "  ann@example.com  " }).q).toBe(
      "ann@example.com"
    );
    expect(parseOrbitUserListParams({ q: "a".repeat(150) }).q).toHaveLength(
      100
    );
  });

  it("strips control characters, NUL included, before trimming and capping", () => {
    // Postgres rejects a 0x00 in a text parameter, which was a 500.
    expect(parseOrbitUserListParams({ q: "an\u0000n\u0007\u001f" }).q).toBe(
      "ann"
    );
    expect(parseOrbitUserListParams({ q: "\u0000\u007f" }).q).toBe("");
    expect(parseOrbitUserListParams({ q: " \tann\n " }).q).toBe("ann");
    expect(
      parseOrbitUserListParams({ q: `${"\u0000".repeat(50)}${"a".repeat(120)}` })
        .q
    ).toHaveLength(100);
  });

  it("unknown status and bad page fall back", () => {
    expect(parseOrbitUserListParams({ page: "-3", status: "x" })).toEqual({
      page: 1,
      q: "",
      status: "all",
    });
    for (const page of ["0", "abc", "2.5", "1e3", "", "99999999999999999999"]) {
      expect(parseOrbitUserListParams({ page }).page).toBe(1);
    }
  });

  it("arrays are ignored", () => {
    expect(
      parseOrbitUserListParams({
        page: ["2", "3"],
        q: ["a", "b"],
        status: ["banned", "active"],
      })
    ).toEqual({ page: 1, q: "", status: "all" });
  });
});

describe("orbitUsersHref", () => {
  it("omits default values", () => {
    expect(orbitUsersHref({ page: 1, q: "", status: "all" })).toBe(
      "/orbit/users"
    );
  });

  it("keeps q and status and encodes q", () => {
    expect(orbitUsersHref({ page: 1, q: "a b&c", status: "banned" })).toBe(
      "/orbit/users?q=a+b%26c&status=banned"
    );
    expect(orbitUsersHref({ page: 2, q: "", status: "all" })).toBe(
      "/orbit/users?page=2"
    );
  });
});

describe("ORBIT_USERS_PAGE_SIZE", () => {
  it("is 50", () => {
    expect(ORBIT_USERS_PAGE_SIZE).toBe(50);
  });
});
