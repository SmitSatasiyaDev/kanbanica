import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  selectCalls: 0,
}));

vi.mock("@/lib/db", () => {
  const select = () => {
    h.selectCalls += 1;
    const rows = h.selectQueue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    for (const m of [
      "from",
      "where",
      "limit",
      "offset",
      "orderBy",
      "leftJoin",
      "innerJoin",
    ]) {
      chain[m] = () => chain;
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return chain;
  };
  return { db: { select: vi.fn(select) } };
});

import { getOrbitUserDetail, listOrbitUsers } from "@/lib/orbit/users";

beforeEach(() => {
  h.selectQueue.length = 0;
  h.selectCalls = 0;
});

describe("getOrbitUserDetail", () => {
  it("detail is null for an unknown id", async () => {
    h.selectQueue.push([], [], []);
    await expect(getOrbitUserDetail("nope")).resolves.toBeNull();
  });

  it("detail returns user, sessions and workspaces from three selects", async () => {
    const createdAt = new Date("2026-12-01T10:00:00Z");
    const expiresAt = new Date("2026-12-08T10:00:00Z");
    h.selectQueue.push(
      [{ email: "ann@example.com", id: "u1", name: "Ann" }],
      [
        {
          createdAt,
          expiresAt,
          id: "s1",
          impersonatedBy: "admin1",
          impersonatorEmail: "root@example.com",
          ipAddress: "10.0.0.1",
        },
        {
          createdAt,
          expiresAt,
          id: "s2",
          impersonatedBy: "gone",
          impersonatorEmail: null,
          ipAddress: null,
        },
      ],
      [
        {
          joinedAt: createdAt,
          role: "OWNER",
          status: "ACTIVE",
          workspaceId: "w1",
          workspaceName: "Acme",
        },
      ]
    );

    const detail = await getOrbitUserDetail("u1");

    expect(h.selectCalls).toBe(3);
    expect(detail?.user.id).toBe("u1");
    expect(detail?.sessions).toEqual([
      {
        createdAt,
        expiresAt,
        id: "s1",
        impersonatedBy: "root@example.com",
        ipAddress: "10.0.0.1",
      },
      {
        createdAt,
        expiresAt,
        id: "s2",
        impersonatedBy: "gone",
        ipAddress: null,
      },
    ]);
    expect(detail?.workspaces).toHaveLength(1);
    expect(detail?.workspaces[0].workspaceName).toBe("Acme");
  });

  it("never returns a session token", async () => {
    h.selectQueue.push(
      [{ id: "u1" }],
      [
        {
          createdAt: new Date(),
          expiresAt: new Date(),
          id: "s1",
          impersonatedBy: null,
          impersonatorEmail: null,
          ipAddress: null,
          token: "secret",
        },
      ],
      []
    );
    const detail = await getOrbitUserDetail("u1");
    expect(detail?.sessions[0]).not.toHaveProperty("token");
  });
});

describe("listOrbitUsers", () => {
  it("returns the page rows and the total", async () => {
    const createdAt = new Date("2026-12-01T10:00:00Z");
    h.selectQueue.push(
      [
        {
          banned: false,
          createdAt,
          email: "ann@example.com",
          id: "u1",
          name: "Ann",
          role: null,
        },
      ],
      [{ count: 51 }]
    );

    const result = await listOrbitUsers({ page: 2, q: "", status: "all" });

    expect(result.total).toBe(51);
    expect(result.users).toHaveLength(1);
    expect(result.users[0].email).toBe("ann@example.com");
  });

  it("totals zero when the count row is missing", async () => {
    h.selectQueue.push([], []);
    const result = await listOrbitUsers({ page: 1, q: "x", status: "banned" });
    expect(result).toEqual({ total: 0, users: [] });
  });
});
