import { describe, expect, it } from "vitest";

// Contract test for the real `web-push` package (no mock). The app calls
// setVapidDetails + sendNotification (lib/notifications/push.ts) and
// generateVAPIDKeys (app/actions/integrations.ts). web-push 4 is ESM-only
// with named exports and no default export, so those call sites must use
// named imports.
describe("web-push module shape", () => {
  it("exposes the functions the app uses as named exports, with no default export", async () => {
    const mod = (await import("web-push")) as Record<string, unknown>;
    expect(mod.default).toBeUndefined();
    expect(typeof mod.setVapidDetails).toBe("function");
    expect(typeof mod.sendNotification).toBe("function");
    expect(typeof mod.generateVAPIDKeys).toBe("function");
  });

  it("generateVAPIDKeys returns a key pair that setVapidDetails accepts", async () => {
    const { generateVAPIDKeys, setVapidDetails } = await import("web-push");
    const keys = generateVAPIDKeys();
    expect(typeof keys.publicKey).toBe("string");
    expect(typeof keys.privateKey).toBe("string");
    expect(() =>
      setVapidDetails(
        "mailto:test@example.com",
        keys.publicKey,
        keys.privateKey
      )
    ).not.toThrow();
  });
});
