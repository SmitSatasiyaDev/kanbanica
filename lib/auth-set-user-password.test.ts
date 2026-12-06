import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it, vi } from "vitest";

// Orbit's "Set password" calls the admin plugin's `auth.api.setUserPassword` on
// the server. The plugin's HTTP route (/api/auth/admin/set-user-password) is
// switched off by `disabledPaths`, which only the HTTP router enforces, so the
// server-side call must keep working. This runs the real Better Auth instance
// on an in-memory store to prove both halves, and that the plugin still checks
// the caller is a signed-in admin.

const h = vi.hoisted(() => ({
  memDb: {
    user: [],
    session: [],
    account: [],
    verification: [],
  } as Record<string, unknown[]>,
}));

vi.mock("better-auth/adapters/drizzle", () => ({
  drizzleAdapter: () => memoryAdapter(h.memDb),
}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/email", () => ({ enqueueEmail: vi.fn() }));
vi.mock("@/lib/integration-settings", () => ({
  getGoogleOAuthSettings: async () => null,
  isPasswordSignupEnabled: async () => true,
  isSmtpConfigured: async () => false,
}));
vi.mock("@/lib/rate-limit-db", () => ({
  peekRateLimit: async () => ({ ok: true, retryAfter: 0, key: "k" }),
  consumeRateLimits: async () => [],
}));

import { auth } from "@/lib/auth";
import { clientIpHeaders } from "@/lib/client-ip/test-helpers";

const PASSWORD = "correct-horse-battery";
const NEW_PASSWORD = "a-brand-new-passphrase";

let ip = 0;
const nextIp = () => clientIpHeaders(`10.2.0.${++ip}`);

const post = (path: string, body: Record<string, unknown>, cookie?: string) =>
  auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        ...(cookie ? { cookie } : {}),
        ...nextIp(),
      },
      body: JSON.stringify(body),
    })
  );

async function signUp(email: string) {
  const res = await post("/sign-up/email", {
    email,
    password: PASSWORD,
    name: email,
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { user: { id: string } }).user.id;
}

async function sessionCookie(email: string, password = PASSWORD) {
  const res = await post("/sign-in/email", { email, password });
  expect(res.status).toBe(200);
  const setCookie = res.headers.getSetCookie();
  return setCookie.map((c) => c.split(";")[0]).join("; ");
}

describe("setUserPassword with the HTTP route disabled", () => {
  it("works server-side for a signed-in admin, and the new password replaces the old", async () => {
    const adminId = await signUp("setpw-admin@example.com");
    const targetId = await signUp("setpw-target@example.com");
    const admin = h.memDb.user.find(
      (u) => (u as { id: string }).id === adminId
    ) as { role: string };
    admin.role = "admin";
    const cookie = await sessionCookie("setpw-admin@example.com");

    // The HTTP route is off, with the same admin cookie.
    const http = await post(
      "/admin/set-user-password",
      { userId: targetId, newPassword: NEW_PASSWORD },
      cookie
    );
    expect(http.status).toBe(404);
    expect(
      (
        await post("/sign-in/email", {
          email: "setpw-target@example.com",
          password: NEW_PASSWORD,
        })
      ).status
    ).toBe(401);

    // The server-side call is not blocked.
    const result = await auth.api.setUserPassword({
      body: { userId: targetId, newPassword: NEW_PASSWORD },
      headers: new Headers({ cookie }),
    });
    expect(result).toEqual({ status: true });

    expect(
      (
        await post("/sign-in/email", {
          email: "setpw-target@example.com",
          password: NEW_PASSWORD,
        })
      ).status
    ).toBe(200);
    expect(
      (
        await post("/sign-in/email", {
          email: "setpw-target@example.com",
          password: PASSWORD,
        })
      ).status
    ).toBe(401);
  });

  it("creates a sign-in password for an account that has none", async () => {
    const adminId = await signUp("setpw-admin2@example.com");
    const admin = h.memDb.user.find(
      (u) => (u as { id: string }).id === adminId
    ) as { role: string };
    admin.role = "admin";
    const cookie = await sessionCookie("setpw-admin2@example.com");
    // A magic-link or Google account: a user row and no credential account.
    h.memDb.user.push({
      id: "setpw-nopw",
      email: "setpw-nopw@example.com",
      name: "No Password",
      emailVerified: true,
      role: "user",
      banned: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await auth.api.setUserPassword({
      body: { userId: "setpw-nopw", newPassword: NEW_PASSWORD },
      headers: new Headers({ cookie }),
    });

    expect(
      (
        await post("/sign-in/email", {
          email: "setpw-nopw@example.com",
          password: NEW_PASSWORD,
        })
      ).status
    ).toBe(200);
  });

  it("refuses a caller who is not an admin", async () => {
    await signUp("setpw-plain@example.com");
    const targetId = await signUp("setpw-victim@example.com");
    const cookie = await sessionCookie("setpw-plain@example.com");

    await expect(
      auth.api.setUserPassword({
        body: { userId: targetId, newPassword: NEW_PASSWORD },
        headers: new Headers({ cookie }),
      })
    ).rejects.toMatchObject({ status: "FORBIDDEN" });

    expect(
      (
        await post("/sign-in/email", {
          email: "setpw-victim@example.com",
          password: PASSWORD,
        })
      ).status
    ).toBe(200);
  });

  it("refuses a caller with no session", async () => {
    const targetId = await signUp("setpw-anon-victim@example.com");

    await expect(
      auth.api.setUserPassword({
        body: { userId: targetId, newPassword: NEW_PASSWORD },
        headers: new Headers(),
      })
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
  });
});
