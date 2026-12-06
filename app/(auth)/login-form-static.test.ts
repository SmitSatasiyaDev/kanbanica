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

  it("leaves navigation after sign-in to callbackURL", () => {
    expect(source).not.toContain("useRouter");
    expect(source).not.toContain("router.");
  });

  it("keeps failures outside react-hook-form so Sign in stays enabled", () => {
    expect(source).not.toContain('setError("root"');
    expect(source).not.toContain("errors.root");
  });

  it("puts the wrong-password hint inside the alert", () => {
    const alert = source.slice(
      source.indexOf("<Alert"),
      source.indexOf("</Alert>")
    );
    expect(alert).toContain("wrongPasswordHint");
  });

  it("gives every link a 24px hit area and the repo focus ring", () => {
    expect(source).toContain("py-1");
    expect(source).toContain("focus-visible:ring-base-content");
    expect(source).not.toMatch(/<a\s+className="underline/u);
  });
});

describe("shared pieces the login form relies on", () => {
  const read = (file: string) =>
    readFileSync(join(process.cwd(), file), "utf8");

  it("the show/hide password button is reachable by keyboard", () => {
    expect(read("components/common/password-input.tsx")).not.toContain(
      "tabIndex"
    );
  });

  it("the auth pages pin an error red that passes contrast on white", () => {
    const css = read("app/globals.css");
    const forceLight = css.slice(css.indexOf(".force-light {"));
    expect(forceLight.slice(0, forceLight.indexOf("\n}"))).toContain(
      "--destructive: #dc2626"
    );
  });

  it("the sign-up switch audit label says open sign-up", () => {
    const actions = read("app/actions/integrations.ts");
    expect(actions).toContain("open sign-up");
    expect(actions).not.toContain("password sign-up ${");
  });

  it("the Orbit Authentication page describes who can create an account", () => {
    expect(
      read("app/(orbit)/orbit/settings/authentication/page.tsx")
    ).toContain("Control who can create an account on this instance.");
  });
});
