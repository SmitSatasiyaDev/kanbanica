import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getSession: vi.fn(),
  hasName: vi.fn(),
  readPendingInvite: vi.fn(),
  readPendingJoin: vi.fn(),
  activate: vi.fn(),
  landing: vi.fn(),
  completeProfileUrl: vi.fn(),
}));

// State for the fake db below. liveAdminRow is NOT mocked: the real one runs
// against this user row, so a banned or demoted row is really refused.
const dbState = vi.hoisted(
  (): {
    userRow: { email: string; role: string; banned: boolean } | null;
    fromTables: unknown[];
  } => ({ userRow: null, fromTables: [] })
);

class Redirect extends Error {
  constructor(public url: string) {
    super(url);
  }
}

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ get: () => undefined })),
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: h.getSession } } }));
vi.mock("@/lib/db", async () => {
  const { user: userTable } = await import("@/db/schema");
  let last: unknown;
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "innerJoin", "where", "orderBy"]) {
    chain[m] = () => chain;
  }
  chain.from = (table: unknown) => {
    last = table;
    dbState.fromTables.push(table);
    return chain;
  };
  chain.limit = () =>
    Promise.resolve(
      last === userTable
        ? dbState.userRow
          ? [dbState.userRow]
          : []
        : [{ workspaceId: "wsA", role: "OWNER" }]
    );
  return { db: chain };
});
vi.mock("@/lib/setup", () => ({ redirectToSetupIfNeeded: vi.fn() }));
vi.mock("@/lib/workspace-landing", () => ({
  getWorkspaceLandingState: h.landing,
}));
vi.mock("@/lib/last-workspace", () => ({ LAST_WORKSPACE_COOKIE: "lw" }));
vi.mock("@/app/actions/workspace", () => ({
  activatePendingInvites: h.activate,
}));
vi.mock("@/lib/pending-join", () => ({
  readPendingInvite: h.readPendingInvite,
  readPendingJoin: h.readPendingJoin,
}));
vi.mock("@/lib/profile-name", () => ({
  userHasDisplayName: h.hasName,
  completeProfileUrl: h.completeProfileUrl,
}));

import PostAuthPage from "@/app/post-auth/page";
import { user } from "@/db/schema";

async function run(next?: string | string[]) {
  try {
    await PostAuthPage({ searchParams: Promise.resolve({ next }) });
  } catch (e) {
    if (e instanceof Redirect) {
      return e.url;
    }
    throw e;
  }
  return null;
}

beforeEach(() => {
  for (const fn of Object.values(h)) {
    fn.mockReset();
  }
  h.getSession.mockResolvedValue({ user: { id: "u1" } });
  h.hasName.mockResolvedValue(true);
  h.readPendingInvite.mockResolvedValue(null);
  h.readPendingJoin.mockResolvedValue(null);
  dbState.userRow = { email: "u@example.com", role: "user", banned: false };
  dbState.fromTables = [];
  h.landing.mockResolvedValue({
    kind: "ACTIVE_SPACE",
    spaceId: "spA",
    listId: null,
  });
  h.completeProfileUrl.mockImplementation(
    (n: string) => `/complete-profile?next=${n}`
  );
});

describe("/post-auth with a next path", () => {
  it("an admin follows next into Orbit", async () => {
    dbState.userRow = { email: "a@example.com", role: "admin", banned: false };
    expect(await run("/orbit/users")).toBe("/orbit/users");
  });

  it("a non-admin never lands in Orbit", async () => {
    expect(await run("/orbit/users")).toBe("/wsA/spA");
  });

  it("a banned admin is treated as a non-admin", async () => {
    // A real admin row that is banned: the real liveAdminRow refuses it.
    dbState.userRow = { email: "a@example.com", role: "admin", banned: true };
    expect(await run("/admin/users")).toBe("/wsA/spA");
    expect(await run("/orbit/users")).toBe("/wsA/spA");
  });

  it("a user row that no longer exists is treated as a non-admin", async () => {
    dbState.userRow = null;
    expect(await run("/orbit/users")).toBe("/wsA/spA");
  });

  it("a non-admin follows an app path", async () => {
    expect(await run("/ws-1")).toBe("/ws-1");
    expect(dbState.fromTables).not.toContain(user);
  });

  it("next=//evil.com is ignored", async () => {
    expect(await run("//evil.com")).toBe("/wsA/spA");
  });

  it("next=/..//evil.com is ignored, not normalized into //evil.com", async () => {
    expect(await run("/..//evil.com")).toBe("/wsA/spA");
    expect(await run("/%2e%2e//evil.com")).toBe("/wsA/spA");
  });

  it("an array next is ignored", async () => {
    expect(await run(["/a", "/b"])).toBe("/wsA/spA");
  });

  it("a pending invite wins over next", async () => {
    h.readPendingInvite.mockResolvedValue("tok");
    expect(await run("/orbit/users")).toBe("/api/invite/consume");
  });

  it("the name step keeps next", async () => {
    h.hasName.mockResolvedValue(false);
    await run("/orbit/users");
    expect(h.completeProfileUrl).toHaveBeenCalledWith(
      "/post-auth?next=%2Forbit%2Fusers"
    );
  });

  it("no session sends to login with next", async () => {
    h.getSession.mockResolvedValue(null);
    expect(await run("/orbit/users")).toBe("/login?next=%2Forbit%2Fusers");
  });
});
