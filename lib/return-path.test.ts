import { describe, expect, it } from "vitest";
import {
  isAdminOnlyPath,
  loginUrl,
  parseSafePath,
  postAuthUrl,
  safeReturnPath,
  singleParam,
} from "@/lib/return-path";

describe("parseSafePath", () => {
  it("keeps a same-origin path with query and hash", () => {
    expect(parseSafePath("/orbit/users?status=banned#x")).toBe(
      "/orbit/users?status=banned#x"
    );
    expect(parseSafePath("/a/../orbit")).toBe("/orbit");
    expect(parseSafePath("/%2F%2Fevil.com")).toBe("/%2F%2Fevil.com");
  });

  it("rejects scheme-relative, backslash, absolute, control-character, array and over-long values", () => {
    for (const v of [
      "//evil.com",
      "/\\evil.com",
      "/a\\b",
      "https://evil.com",
      "javascript:alert(1)",
      "/\tevil",
      "/a\u007f",
      "",
      "orbit",
      undefined,
      null,
      42,
      ["/a"],
      `/${"a".repeat(2048)}`,
    ]) {
      expect(parseSafePath(v)).toBeNull();
    }
  });

  it("rejects values that normalize into a scheme-relative path", () => {
    // URL normalization collapses the dot segments, so the shape checks on the
    // raw input are not enough: each of these comes out as "//evil.com".
    for (const v of [
      "/..//evil.com",
      "/.//evil.com",
      "/a/..//evil.com",
      "/%2e%2e//evil.com",
      "/a/%2E%2E//evil.com",
    ]) {
      expect(parseSafePath(v)).toBeNull();
      expect(safeReturnPath(v)).toBeNull();
    }
  });

  it("rejects an input whose normalized form is over-long", () => {
    // Each inner space becomes %20, so a short input can grow past the cap.
    expect(parseSafePath(`/${"a ".repeat(600)}x`)).toBeNull();
    expect(parseSafePath(`/${"a ".repeat(300)}x`)).not.toBeNull();
  });
});

describe("safeReturnPath", () => {
  it("refuses auth and API targets on a segment boundary", () => {
    for (const v of [
      "/login",
      "/login?next=/x",
      "/api/join/consume",
      "/post-auth",
      "/admin/login",
      "/complete-profile",
      "/setup",
      "/signup",
      "/forgot-password",
      "/reset-password/x",
      "/_next/x",
    ]) {
      expect(safeReturnPath(v)).toBeNull();
    }
    expect(safeReturnPath("/loginx")).toBe("/loginx");
    expect(safeReturnPath("/admin/users")).toBe("/admin/users");
  });
});

describe("isAdminOnlyPath", () => {
  it("is true only for /orbit and /admin on a segment boundary", () => {
    expect(isAdminOnlyPath("/orbit")).toBe(true);
    expect(isAdminOnlyPath("/orbit/users?x=1")).toBe(true);
    expect(isAdminOnlyPath("/admin")).toBe(true);
    expect(isAdminOnlyPath("/orbital")).toBe(false);
    expect(isAdminOnlyPath("/administrator")).toBe(false);
    expect(isAdminOnlyPath("/ws-1/space/list/l")).toBe(false);
  });
});

describe("url builders", () => {
  it("builds encoded post-auth and login URLs", () => {
    expect(postAuthUrl(null)).toBe("/post-auth");
    expect(postAuthUrl("/orbit/users?status=banned")).toBe(
      "/post-auth?next=%2Forbit%2Fusers%3Fstatus%3Dbanned"
    );
    expect(loginUrl("/orbit")).toBe("/login?next=%2Forbit");
    expect(loginUrl(null)).toBe("/login");
    expect(singleParam(["/a", "/b"])).toBeUndefined();
    expect(singleParam("/a")).toBe("/a");
  });
});
