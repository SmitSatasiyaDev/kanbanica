import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_SECRET_SHORT_WARNING,
  isAppSecretTooShort,
} from "@/lib/app-secret";

async function loadEnv(vars: Record<string, string>) {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgresql://u:p@localhost:5432/db");
  vi.stubEnv("APP_URL", "https://tasks.example.com");
  for (const [key, value] of Object.entries(vars)) {
    vi.stubEnv(key, value);
  }
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await import("@/lib/env");
  return warn;
}

describe("isAppSecretTooShort", () => {
  it("31 characters is too short, 32 is not", () => {
    expect(isAppSecretTooShort("a".repeat(31))).toBe(true);
    expect(isAppSecretTooShort("a".repeat(32))).toBe(false);
  });
});

describe("APP_SECRET length warning in lib/env", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("production warns once for a short secret", async () => {
    const warn = await loadEnv({
      NODE_ENV: "production",
      APP_SECRET: "short-secret",
      NEXT_PHASE: "",
    });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(APP_SECRET_SHORT_WARNING);
  });

  it("no warning for a 64-character secret", async () => {
    const warn = await loadEnv({
      NODE_ENV: "production",
      APP_SECRET: "a".repeat(64),
      NEXT_PHASE: "",
    });

    expect(warn).not.toHaveBeenCalled();
  });

  it("no warning during the build phase", async () => {
    const warn = await loadEnv({
      NODE_ENV: "production",
      APP_SECRET: "short-secret",
      NEXT_PHASE: "phase-production-build",
    });

    expect(warn).not.toHaveBeenCalled();
  });

  it("no warning outside production", async () => {
    const warn = await loadEnv({
      NODE_ENV: "development",
      APP_SECRET: "short-secret",
      NEXT_PHASE: "",
    });

    expect(warn).not.toHaveBeenCalled();
  });
});
