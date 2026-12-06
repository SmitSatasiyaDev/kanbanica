import { describe, expect, it } from "vitest";
import { authClientErrorMessage, authErrorMessage } from "./auth-errors";

describe("authErrorMessage", () => {
  it("maps BANNED_USER to a clear message", () => {
    const message = authErrorMessage("BANNED_USER", "Better Auth text");
    expect(message).toContain("suspended");
    expect(message).not.toBe("Better Auth text");
  });

  it("maps the same code through the client helper", () => {
    expect(authClientErrorMessage({ code: "BANNED_USER" })).toBe(
      authErrorMessage("BANNED_USER")
    );
  });

  it("falls back to the given text for an unknown code", () => {
    expect(authErrorMessage("SOMETHING_NEW", "Fallback")).toBe("Fallback");
  });

  it("shows the server's own text for the per-account sign-in lock", () => {
    // The text says how long to wait, so it must not be replaced by the
    // generic 429 copy.
    const message =
      "Too many failed sign-in attempts for this account. Try again in 12 minutes.";
    expect(
      authClientErrorMessage({
        code: "TOO_MANY_SIGN_IN_ATTEMPTS",
        message,
        status: 429,
      })
    ).toBe(message);
  });
});
