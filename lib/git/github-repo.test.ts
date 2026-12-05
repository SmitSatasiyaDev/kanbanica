import { describe, expect, it } from "vitest";
import { normalizeRepoFullName } from "@/lib/git/github-repo";

describe("normalizeRepoFullName", () => {
  it("accepts owner/name and repo URLs with .git", () => {
    expect(normalizeRepoFullName("Acme/Web")).toBe("acme/web");
    expect(normalizeRepoFullName("  acme/web  ")).toBe("acme/web");
    expect(normalizeRepoFullName("https://github.com/Acme/Web")).toBe(
      "acme/web"
    );
    expect(normalizeRepoFullName("https://github.com/acme/web.git")).toBe(
      "acme/web"
    );
    expect(normalizeRepoFullName("https://github.com/acme/web/")).toBe(
      "acme/web"
    );
    expect(normalizeRepoFullName("acme/my_repo.v2-x")).toBe(
      "acme/my_repo.v2-x"
    );
  });

  it("rejects spaces, three segments and 101-character parts", () => {
    expect(normalizeRepoFullName("acme /web")).toBeNull();
    expect(normalizeRepoFullName("acme/we b")).toBeNull();
    expect(normalizeRepoFullName("acme/web/extra")).toBeNull();
    expect(
      normalizeRepoFullName("https://github.com/acme/web/tree/main")
    ).toBeNull();
    expect(normalizeRepoFullName(`${"a".repeat(101)}/web`)).toBeNull();
    expect(normalizeRepoFullName(`acme/${"a".repeat(101)}`)).toBeNull();
    expect(normalizeRepoFullName(`${"a".repeat(100)}/${"b".repeat(100)}`)).toBe(
      `${"a".repeat(100)}/${"b".repeat(100)}`
    );
  });

  it("rejects an owner with a dot, so a URL without a scheme is not read as owner/name", () => {
    // "github.com/acme" would otherwise parse as owner "github.com", repo "acme".
    expect(normalizeRepoFullName("github.com/acme")).toBeNull();
    expect(normalizeRepoFullName("www.github.com/acme")).toBeNull();
    expect(normalizeRepoFullName("a.b/web")).toBeNull();
    // A dot in the repository name is still fine.
    expect(normalizeRepoFullName("acme/web.js")).toBe("acme/web.js");
  });

  it("rejects empty, dot-only and foreign-host input", () => {
    expect(normalizeRepoFullName("")).toBeNull();
    expect(normalizeRepoFullName("acme")).toBeNull();
    expect(normalizeRepoFullName("acme/")).toBeNull();
    expect(normalizeRepoFullName("/web")).toBeNull();
    expect(normalizeRepoFullName("acme/..")).toBeNull();
    expect(normalizeRepoFullName("./web")).toBeNull();
    expect(normalizeRepoFullName("acme/.git")).toBeNull();
    expect(normalizeRepoFullName("https://gitlab.com/acme/web")).toBeNull();
    expect(
      normalizeRepoFullName("https://github.com.evil.io/acme/web")
    ).toBeNull();
    expect(normalizeRepoFullName("http://github.com/acme/web")).toBeNull();
  });
});
