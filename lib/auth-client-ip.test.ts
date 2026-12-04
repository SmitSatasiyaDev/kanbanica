import { afterEach, describe, expect, it, vi } from "vitest";

// Same inert stand-ins as lib/auth-disabled-paths.test.ts: the requests below
// are throttled or rejected before any DB, email or settings call matters.
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/email", () => ({ enqueueEmail: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/integration-settings", () => ({
  getGoogleOAuthSettings: vi.fn().mockResolvedValue(null),
  isPasswordSignupEnabled: vi.fn().mockResolvedValue(false),
  isSmtpConfigured: vi.fn().mockResolvedValue(false),
}));

// `/sign-up/email` allows 5 requests per minute per client (lib/auth.ts), so
// the 6th from the same client is throttled with 429.
const LIMIT = 5;

// What server.mjs does before Next.js loads any app code: publish the random
// internal header name it will set on every request.
const HEADER = "x-kanbanica-client-ip-00112233445566778899aabbccddeeff";
const shared = globalThis as {
  __kanbanicaClientIpHeader?: string;
  __kanbanicaLegacyClientIpEnvWarned?: boolean;
};

// The rate-limit store outlives vi.resetModules(), so every test uses its own
// client addresses.

async function loadAuth(vars: Record<string, string> = {}) {
  vi.resetModules();
  for (const key of ["CLIENT_IP_HEADER", "TRUSTED_PROXY_IPS"]) {
    vi.stubEnv(key, vars[key] ?? "");
  }
  shared.__kanbanicaClientIpHeader = HEADER;
  return (await import("@/lib/auth")).auth;
}

type Auth = Awaited<ReturnType<typeof loadAuth>>;

async function statuses(
  auth: Auth,
  headersFor: (i: number) => Record<string, string>,
  count = LIMIT + 2
) {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const res = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          ...headersFor(i),
        },
        body: JSON.stringify({
          email: `user${i}@example.com`,
          password: "correct-horse-battery",
          name: "x",
        }),
      })
    );
    out.push(res.status);
  }
  return out;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  shared.__kanbanicaClientIpHeader = undefined;
  shared.__kanbanicaLegacyClientIpEnvWarned = undefined;
});

describe("auth rate limiting client IP", () => {
  it("reads the client IP only from the internal header server.mjs sets", async () => {
    const auth = await loadAuth();
    expect(auth.options.advanced?.ipAddress).toEqual({
      ipAddressHeaders: [HEADER],
    });
    expect(auth.options.rateLimit?.enabled).toBe(true);
    expect(auth.options.rateLimit?.customRules?.["/sign-up/email"]).toEqual({
      window: 60,
      max: 5,
    });
  }, 60_000);

  it("throttles the same client after the limit", async () => {
    const auth = await loadAuth();
    const codes = await statuses(auth, () => ({ [HEADER]: "203.0.113.7" }));
    expect(codes.slice(0, LIMIT)).not.toContain(429);
    expect(codes.slice(LIMIT)).toEqual([429, 429]);
  }, 60_000);

  it("gives distinct clients separate buckets", async () => {
    const auth = await loadAuth();
    const codes = await statuses(auth, (i) => ({
      [HEADER]: `192.0.2.${i + 1}`,
    }));
    expect(codes).not.toContain(429);
  }, 60_000);

  it("ignores a rotating client-sent X-Forwarded-For", async () => {
    const auth = await loadAuth();
    const codes = await statuses(auth, (i) => ({
      "x-forwarded-for": `198.51.100.${i + 1}`,
      [HEADER]: "203.0.113.8",
    }));
    expect(codes.slice(0, LIMIT)).not.toContain(429);
    expect(codes.slice(LIMIT)).toEqual([429, 429]);
  }, 60_000);

  it("ignores X-Real-IP and CF-Connecting-IP sent straight to the app", async () => {
    const auth = await loadAuth();
    const codes = await statuses(auth, (i) => ({
      "x-real-ip": `198.51.100.${100 + i}`,
      "cf-connecting-ip": `198.51.100.${200 + i}`,
      [HEADER]: "203.0.113.11",
    }));
    expect(codes.slice(LIMIT)).toEqual([429, 429]);
  }, 60_000);

  it("starts and warns when the removed CLIENT_IP_HEADER / TRUSTED_PROXY_IPS are still set", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const auth = await loadAuth({
      CLIENT_IP_HEADER: "x real ip",
      TRUSTED_PROXY_IPS: "not-an-ip",
    });
    expect(auth.options.advanced?.ipAddress).toEqual({
      ipAddressHeaders: [HEADER],
    });
    const messages = warn.mock.calls.map((call) => String(call[0]));
    const legacy = messages.filter((m) => m.includes("no longer used"));
    expect(legacy).toHaveLength(1);
    expect(legacy[0]).toContain("CLIENT_IP_HEADER, TRUSTED_PROXY_IPS");

    // The old header is not read either.
    const codes = await statuses(auth, (i) => ({
      "x-real-ip": `198.51.100.${50 + i}`,
      [HEADER]: "203.0.113.12",
    }));
    expect(codes.slice(LIMIT)).toEqual([429, 429]);
  }, 60_000);
});
