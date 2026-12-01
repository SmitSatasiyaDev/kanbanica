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

// The rate-limit store outlives vi.resetModules(), so every test uses its own
// client addresses.

async function loadAuth(vars: Record<string, string> = {}) {
  vi.resetModules();
  for (const key of ["CLIENT_IP_HEADER", "TRUSTED_PROXY_IPS"]) {
    vi.stubEnv(key, vars[key] ?? "");
  }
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
});

describe("auth rate limiting client IP", () => {
  it("keeps Better Auth's default when nothing is configured", async () => {
    const auth = await loadAuth();
    expect(auth.options.advanced?.ipAddress).toBeUndefined();
    expect(auth.options.rateLimit?.enabled).toBe(true);
  }, 60_000);

  it("default: same X-Forwarded-For is throttled after the limit", async () => {
    const auth = await loadAuth();
    const codes = await statuses(auth, () => ({
      "x-forwarded-for": "203.0.113.7",
    }));
    expect(codes.slice(0, LIMIT)).not.toContain(429);
    expect(codes.slice(LIMIT)).toEqual([429, 429]);
  }, 60_000);

  // Documents the trade-off of the unset default: the header is client
  // controlled, so a deployment reachable without a proxy that overwrites it
  // is only as strong as this. Configure CLIENT_IP_HEADER / TRUSTED_PROXY_IPS.
  it("default: a rotating single-value X-Forwarded-For is taken at face value", async () => {
    const auth = await loadAuth();
    const codes = await statuses(auth, (i) => ({
      "x-forwarded-for": `192.0.2.${100 + i}`,
    }));
    expect(codes).not.toContain(429);
  }, 60_000);

  it("CLIENT_IP_HEADER: a rotating spoofed X-Forwarded-For no longer evades the limit", async () => {
    const auth = await loadAuth({ CLIENT_IP_HEADER: "X-Real-IP" });
    expect(auth.options.advanced?.ipAddress).toEqual({
      ipAddressHeaders: ["x-real-ip"],
    });
    const codes = await statuses(auth, (i) => ({
      "x-forwarded-for": `198.51.100.${i + 1}`,
      "x-real-ip": "203.0.113.8",
    }));
    expect(codes.slice(0, LIMIT)).not.toContain(429);
    expect(codes.slice(LIMIT)).toEqual([429, 429]);
  }, 60_000);

  it("CLIENT_IP_HEADER: distinct clients behind the proxy get separate buckets", async () => {
    const auth = await loadAuth({ CLIENT_IP_HEADER: "x-real-ip" });
    const codes = await statuses(auth, (i) => ({
      "x-real-ip": `192.0.2.${i + 1}`,
    }));
    expect(codes).not.toContain(429);
  }, 60_000);

  it("refuses to start with an invalid TRUSTED_PROXY_IPS entry", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(loadAuth({ TRUSTED_PROXY_IPS: "not-an-ip" })).rejects.toThrow(
      "Invalid environment variables"
    );
    errorSpy.mockRestore();
  }, 60_000);

  it("refuses to start with an invalid CLIENT_IP_HEADER", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(loadAuth({ CLIENT_IP_HEADER: "x real ip" })).rejects.toThrow(
      "Invalid environment variables"
    );
    errorSpy.mockRestore();
  }, 60_000);

  it("TRUSTED_PROXY_IPS: a spoofed leftmost X-Forwarded-For entry is ignored", async () => {
    const auth = await loadAuth({ TRUSTED_PROXY_IPS: "10.0.0.1" });
    expect(auth.options.advanced?.ipAddress).toEqual({
      trustedProxies: ["10.0.0.1"],
    });
    const codes = await statuses(auth, (i) => ({
      // Attacker prepends a fresh fake address; the proxy appends the real
      // client (203.0.113.9), then its own address is the last hop.
      "x-forwarded-for": `198.51.100.${i + 1}, 203.0.113.9, 10.0.0.1`,
    }));
    expect(codes.slice(0, LIMIT)).not.toContain(429);
    expect(codes.slice(LIMIT)).toEqual([429, 429]);
  }, 60_000);
});
