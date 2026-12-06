import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  admin: vi.fn(),
  audit: vi.fn(),
  imp: vi.fn(),
  targetRows: [] as unknown[],
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));
vi.mock("@/lib/admin-auth", () => ({ getAdminSession: h.admin }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/auth", () => ({ auth: { api: { impersonateUser: h.imp } } }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ["from", "where", "limit"]) {
        chain[m] = () => chain;
      }
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(h.targetRows).then(resolve);
      return chain;
    },
  },
}));
vi.mock("@/lib/env", () => ({
  env: { APP_URL: "https://tasks.example.com" },
}));

import { POST } from "./route";

const SESSION_COOKIE = "better-auth.session_token=s1.sig; Path=/; HttpOnly";
const ADMIN_COOKIE = "better-auth.admin_session=s0.sig; Path=/; HttpOnly";

function call(origin?: string) {
  const headers = new Headers();
  if (origin !== undefined) {
    headers.set("origin", origin);
  }
  return POST(
    new Request("http://localhost/x", { method: "POST", headers }) as never,
    { params: Promise.resolve({ id: "u2" }) }
  );
}

function adminWithCookies() {
  h.admin.mockResolvedValue({ user: { id: "a1", email: "a@x.io" } });
  const authHeaders = new Headers();
  authHeaders.append("set-cookie", SESSION_COOKIE);
  h.imp.mockResolvedValue({ headers: authHeaders, response: {} });
}

describe("POST /api/admin/users/[id]/impersonate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    h.targetRows = [{ id: "u2", role: "user" }];
  });

  it("refuses an admin target and creates nothing", async () => {
    adminWithCookies();
    h.targetRows = [{ id: "u2", role: "admin" }];

    const res = await call();

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "Admins can't be impersonated.",
    });
    expect(h.imp).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("refuses to impersonate yourself", async () => {
    h.admin.mockResolvedValue({ user: { id: "u2", email: "a@x.io" } });

    const res = await call();

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "You can't impersonate your own account.",
    });
    expect(h.imp).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("an unknown user is a 404 and nothing is created", async () => {
    adminWithCookies();
    h.targetRows = [];

    const res = await call();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "User not found." });
    expect(h.imp).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });


  it("non-admin gets 403 and nothing is created", async () => {
    h.admin.mockResolvedValue(null);

    const res = await call();

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
    expect(h.imp).not.toHaveBeenCalled();
  });

  it("admin gets the impersonation cookies, not the token", async () => {
    h.admin.mockResolvedValue({ user: { id: "a1", email: "a@x.io" } });
    const authHeaders = new Headers();
    authHeaders.append("set-cookie", SESSION_COOKIE);
    authHeaders.append("set-cookie", ADMIN_COOKIE);
    h.imp.mockResolvedValue({
      headers: authHeaders,
      response: {
        session: { token: "secret-session-token" },
        user: { id: "u2" },
      },
    });

    const res = await call();
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ url: "/" });
    expect(text).not.toContain("secret-session-token");
    expect(res.headers.getSetCookie()).toEqual([SESSION_COOKIE, ADMIN_COOKIE]);
    expect(h.imp).toHaveBeenCalledWith(
      expect.objectContaining({ body: { userId: "u2" }, returnHeaders: true })
    );
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "impersonation_started",
        entityId: "u2",
      })
    );
  });

  it("failure keeps the 500 body and writes no audit", async () => {
    h.admin.mockResolvedValue({ user: { id: "a1", email: "a@x.io" } });
    h.imp.mockRejectedValue(new Error("boom"));

    const res = await call();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to impersonate user" });
    expect(h.audit).not.toHaveBeenCalled();
  });

  // The server-side auth.api call skips Better Auth's own origin check, so the
  // route must refuse a cross-site POST itself.
  it("a foreign Origin gets 403 and nothing is created", async () => {
    adminWithCookies();

    const res = await call("https://evil.example.net");

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden" });
    expect(h.imp).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("an Origin matching APP_URL is allowed", async () => {
    adminWithCookies();

    const res = await call("https://tasks.example.com");

    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toEqual([SESSION_COOKIE]);
    expect(h.imp).toHaveBeenCalledTimes(1);
  });

  it("a request without an Origin header keeps working", async () => {
    adminWithCookies();

    const res = await call();

    expect(res.status).toBe(200);
    expect(h.imp).toHaveBeenCalledTimes(1);
  });

  it("the workspace layout mounts the exit banner", () => {
    const layout = readFileSync(
      join(process.cwd(), "app/(app)/[workspaceId]/layout.tsx"),
      "utf8"
    );

    expect(layout).toContain("ImpersonationBanner");
    expect(layout).toContain("impersonatedBy");
  });

  it("the exit banner returns to the Orbit user page", () => {
    const banner = readFileSync(
      join(process.cwd(), "components/orbit/impersonation-banner.tsx"),
      "utf8"
    );

    expect(banner).toContain("`/orbit/users/${userId}`");
    expect(banner).not.toContain("/admin");
  });
});
