import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ eq: vi.fn(), and: vi.fn() }));

vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
// Record the conditions the helper builds; the real builders still run.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.eq.mockImplementation(actual.eq);
  h.and.mockImplementation(actual.and);
  return { ...actual, eq: h.eq, and: h.and };
});

import { space } from "@/db/schema";
import { db } from "@/lib/db";
import { spaceRecipientUserIds } from "@/lib/space-recipients";
import { dbState } from "@/test/authz-mock";

beforeEach(() => {
  dbState.reset();
  h.eq.mockClear();
  h.and.mockClear();
});

// True when some `and(...)` was built from exactly these `eq(column, value)`
// conditions (any order, nothing extra).
function builtAnd(pairs: [unknown, unknown][]) {
  const eqOf = (cond: unknown) => {
    const i = h.eq.mock.results.findIndex((r) => r.value === cond);
    return i === -1 ? null : h.eq.mock.calls[i];
  };
  return h.and.mock.calls.some(
    (args: unknown[]) =>
      args.length === pairs.length &&
      pairs.every(([col, val]) =>
        args.some((a) => {
          const c = eqOf(a);
          return c !== null && c[0] === col && c[1] === val;
        })
      )
  );
}

describe("spaceRecipientUserIds", () => {
  it("returns no one for a space outside the workspace", async () => {
    // The space lookup is scoped to the workspace and finds no row. The
    // member rows after it would make an OWNER a recipient if they were read.
    dbState.selectQueue = [[], [{ userId: "u-owner", role: "OWNER" }], []];

    expect(await spaceRecipientUserIds("ws-1", "space-V")).toEqual([]);
    expect(db.select).toHaveBeenCalledTimes(1);
    // The space lookup binds the space to the workspace in one condition.
    expect(
      builtAnd([
        [space.id, "space-V"],
        [space.workspaceId, "ws-1"],
      ])
    ).toBe(true);
  });

  it("lists owners and members of a public space in the workspace", async () => {
    dbState.selectQueue = [
      [{ isPrivate: false }],
      [
        { userId: "u-owner", role: "OWNER" },
        { userId: "u-member", role: "MEMBER" },
        { userId: "u-guest", role: "GUEST" },
      ],
      [],
    ];

    expect(await spaceRecipientUserIds("ws-1", "space-A")).toEqual([
      "u-owner",
      "u-member",
    ]);
  });
});
