import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PUBLISHED = "x-kanbanica-client-ip-fedcba9876543210fedcba9876543210";

/** Where server.mjs publishes the name before Next.js loads any app code. */
const published = globalThis as { __kanbanicaClientIpHeader?: string };

/** A fresh copy of the module, as a new process would load it. */
async function load() {
  vi.resetModules();
  return await import("./header");
}

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  published.__kanbanicaClientIpHeader = undefined;
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  published.__kanbanicaClientIpHeader = undefined;
  vi.unstubAllEnvs();
  warn.mockRestore();
});

describe("clientIpHeaderName", () => {
  it("returns the name server.mjs published on globalThis", async () => {
    published.__kanbanicaClientIpHeader = PUBLISHED;
    const { clientIpHeaderName } = await load();
    expect(clientIpHeaderName()).toBe(PUBLISHED);
  });

  it("falls back to a random internal name when none is published", async () => {
    const { clientIpHeaderName } = await load();
    const name = clientIpHeaderName();
    expect(name).toMatch(/^x-kanbanica-client-ip-[0-9a-f]{32}$/u);
    expect(clientIpHeaderName()).toBe(name);
  });

  it("picks a different fallback in every process", async () => {
    const first = (await load()).clientIpHeaderName();
    const second = (await load()).clientIpHeaderName();
    expect(first).not.toBe(second);
  });

  it("warns once in production when started without server.mjs", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "");
    const { clientIpHeaderName } = await load();
    clientIpHeaderName();
    clientIpHeaderName();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("server.mjs");
  });

  it("does not warn in production when server.mjs published the name", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "");
    published.__kanbanicaClientIpHeader = PUBLISHED;
    const { clientIpHeaderName } = await load();
    clientIpHeaderName();
    expect(warn).not.toHaveBeenCalled();
  });

  it("does not warn outside production", async () => {
    const { clientIpHeaderName } = await load();
    clientIpHeaderName();
    expect(warn).not.toHaveBeenCalled();
  });

  it("does not warn during next build", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    const { clientIpHeaderName } = await load();
    clientIpHeaderName();
    expect(warn).not.toHaveBeenCalled();
  });
});
