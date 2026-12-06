import { beforeAll, describe, expect, it, vi } from "vitest";
import { DISABLED_AUTH_PATHS } from "@/lib/auth-disabled-paths";

// Importing the real `auth` instance pulls in the DB client, email queue and
// integration settings. None of them are touched by a request that is rejected
// at the router, so inert stand-ins are enough.
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/email", () => ({ enqueueEmail: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/integration-settings", () => ({
  getGoogleOAuthSettings: vi.fn().mockResolvedValue(null),
  isPasswordSignupEnabled: vi.fn().mockResolvedValue(false),
  isSmtpConfigured: vi.fn().mockResolvedValue(false),
}));

const EXPECTED_DISABLED = [
  "/email-otp/send-verification-otp",
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/email-otp/reset-password",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
  // The admin plugin's HTTP surface. Orbit's server actions and the impersonate
  // route are the only admin paths (they keep the last-admin guard, session
  // cleanup and audit); only stop-impersonating and has-permission stay.
  "/admin/set-role",
  "/admin/get-user",
  "/admin/create-user",
  "/admin/update-user",
  "/admin/list-users",
  "/admin/list-user-sessions",
  "/admin/unban-user",
  "/admin/ban-user",
  "/admin/impersonate-user",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
  "/admin/remove-user",
  "/admin/set-user-password",
];

const ADMIN_PATHS_KEPT = ["/admin/stop-impersonating", "/admin/has-permission"];

function post(path: string, body: unknown) {
  return new Request(`http://localhost:3000/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify(body),
  });
}

describe("DISABLED_AUTH_PATHS", () => {
  it("lists every unused emailOTP endpoint and the admin plugin's HTTP routes", () => {
    expect([...DISABLED_AUTH_PATHS].sort()).toEqual(
      [...EXPECTED_DISABLED].sort()
    );
  });

  it("does not list the code sign-in route", () => {
    expect(DISABLED_AUTH_PATHS).not.toContain("/sign-in/email-otp");
  });

  it("keeps the admin routes the app still needs", () => {
    for (const path of ADMIN_PATHS_KEPT) {
      expect(DISABLED_AUTH_PATHS).not.toContain(path);
    }
  });
});

describe("auth instance", () => {
  let auth: typeof import("@/lib/auth")["auth"];

  // The first import builds the whole Better Auth context; give it room.
  beforeAll(async () => {
    ({ auth } = await import("@/lib/auth"));
  }, 60_000);

  it("is configured with the disabled paths", async () => {
    expect(auth.options.disabledPaths).toEqual(
      expect.arrayContaining(EXPECTED_DISABLED)
    );
    expect(auth.options.disabledPaths).not.toContain("/sign-in/email-otp");
  });

  it.each(EXPECTED_DISABLED)("answers 404 for POST %s", async (path) => {
    const res = await auth.handler(
      post(path, {
        email: "victim@example.com",
        otp: "000000",
        type: "forget-password",
        password: "hunter2hunter2",
      })
    );
    expect(res.status).toBe(404);
  });

  // `disabledPaths` compares the request path to the listed string, while the
  // router decides which endpoint answers. A spelling the comparison misses but
  // the router still maps to the endpoint would bypass the block. Each variant
  // below must still answer 404. Checked against Better Auth 1.7.29: its
  // router (skipTrailingSlashes is off) does not map a trailing slash, a doubled
  // slash, a different case or an encoded character to the endpoint at all, and
  // the URL parser folds a dot segment into the exact path that `disabledPaths`
  // compares. The test keeps it that way across upgrades.
  const SPELLINGS: [string, (path: string) => string][] = [
    ["a trailing slash", (p) => `${p}/`],
    ["two trailing slashes", (p) => `${p}//`],
    ["a doubled slash before the route", (p) => `/${p}`],
    [
      "a doubled slash inside the route",
      (p) => p.replace(/^(\/[^/]+)\//, "$1//"),
    ],
    ["a dot segment", (p) => p.replace(/^(\/[^/]+)\//, "$1/./")],
    ["a parent segment", (p) => p.replace(/^(\/[^/]+)\//, "$1/../$1/")],
    ["upper case", (p) => p.toUpperCase()],
    ["an encoded slash", (p) => p.replace(/^(\/[^/]+)\//, "$1%2F")],
    ["an encoded letter", (p) => p.replace(/-/u, "%2d")],
  ];

  describe.each(SPELLINGS)("a request with %s", (_label, spell) => {
    it.each(EXPECTED_DISABLED)("answers 404 for POST %s", async (path) => {
      const res = await auth.handler(
        post(spell(path), {
          email: "victim@example.com",
          otp: "000000",
          type: "forget-password",
          password: "hunter2hunter2",
          userId: "u1",
          role: "admin",
        })
      );
      expect(res.status).toBe(404);
    });
  });

  // Every admin endpoint the plugin registers is either disabled or kept on
  // purpose. A new one arriving with a Better Auth upgrade fails this test
  // instead of becoming a silent guard bypass.
  it("accounts for every admin plugin endpoint", () => {
    const registered = Object.values(auth.api as Record<string, unknown>)
      .map((endpoint) => (endpoint as { path?: string }).path)
      .filter((path): path is string => !!path?.startsWith("/admin/"));

    expect(registered.length).toBeGreaterThan(0);
    for (const path of registered) {
      const accounted =
        EXPECTED_DISABLED.includes(path) || ADMIN_PATHS_KEPT.includes(path);
      expect(accounted, `${path} is neither disabled nor kept`).toBe(true);
    }
  });

  it("stop-impersonating and has-permission still reach their handlers over HTTP", async () => {
    for (const path of ADMIN_PATHS_KEPT) {
      const res = await auth.handler(post(path, {}));
      // 401/403/400 from the endpoint itself, never the router's 404.
      expect(res.status, path).not.toBe(404);
    }
  });

  // `disabledPaths` is enforced by the HTTP router only (`onRequest`). The
  // server-side `auth.api.*` functions the app calls (the impersonate route)
  // do not go through it: they run the endpoint and fail on its own checks.
  it("server-side auth.api calls are not blocked by disabledPaths", async () => {
    const calls: [string, () => Promise<unknown>][] = [
      [
        "impersonateUser",
        () =>
          auth.api.impersonateUser({
            body: { userId: "u1" },
            headers: new Headers(),
          }),
      ],
      [
        "setRole",
        () =>
          auth.api.setRole({
            body: { role: "user", userId: "u1" },
            headers: new Headers(),
          }),
      ],
      [
        "banUser",
        () =>
          auth.api.banUser({ body: { userId: "u1" }, headers: new Headers() }),
      ],
      [
        "removeUser",
        () =>
          auth.api.removeUser({
            body: { userId: "u1" },
            headers: new Headers(),
          }),
      ],
    ];

    for (const [name, call] of calls) {
      // Reaches the endpoint's own session check: 401 UNAUTHORIZED. A blocked
      // route would answer 404 NOT_FOUND instead.
      await expect(call(), name).rejects.toMatchObject({
        status: "UNAUTHORIZED",
      });
    }
  });

  it("still routes /sign-in/email-otp", async () => {
    const res = await auth.handler(
      post("/sign-in/email-otp", { email: "nobody@example.com", otp: "000000" })
    );
    expect(res.status).not.toBe(404);
  });
});
