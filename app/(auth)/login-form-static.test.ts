import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(process.cwd(), "app/(auth)/_components/auth-form.tsx"),
  "utf8"
);

describe("the login form source", () => {
  it("the form never calls sign-up", () => {
    expect(source).not.toContain("/signup");
    expect(source).not.toContain("signUp.");
  });

  it("the form always renders the password field", () => {
    expect(source).toContain('name="password"');
    expect(source).not.toContain("passwordEnabled");
  });

  it("every callbackURL carries next", () => {
    expect(source).not.toContain('callbackURL: "/post-auth"');
    expect(source).toContain("postAuthUrl(next)");
  });

  it("no unused card variant is left", () => {
    expect(source).not.toContain("DEFAULT_METHODS");
    expect(source).not.toContain("export function LoginForm(");
    expect(source).not.toContain("AuthForm");
  });
});
