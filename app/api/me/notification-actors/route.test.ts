import { beforeEach, describe, expect, it, vi } from "vitest";

// The Inbox "User" filter lists the people whose actions the viewer was told
// about. GitHub is not a person and has no user row, so it is added as a fixed
// entry, and only when the viewer has a notification from it (the filter value
// is the notification's actor id, `system:github`).

const h = vi.hoisted(() => ({ selectQueue: [] as unknown[][] }));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: { getSession: vi.fn(async () => ({ user: { id: "u1" } })) },
  },
}));
vi.mock("@/lib/db", () => {
  const chain = () => {
    const rows = h.selectQueue.shift() ?? [];
    const c: Record<string, unknown> = {};
    for (const m of ["from", "innerJoin", "where", "orderBy"]) {
      c[m] = () => c;
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    c.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve);
    return c;
  };
  return { db: { selectDistinct: vi.fn(chain) } };
});

import { GET } from "@/app/api/me/notification-actors/route";

beforeEach(() => {
  h.selectQueue.length = 0;
});

describe("GET /api/me/notification-actors", () => {
  it("lists people only when no system notification exists", async () => {
    h.selectQueue.push([{ id: "u2", name: "Ada", image: null }], []);
    const body = await (await GET()).json();
    expect(body.actors).toEqual([{ id: "u2", name: "Ada", image: null }]);
  });

  it("adds GitHub as a fixed entry when the viewer has a notification from it", async () => {
    h.selectQueue.push(
      [
        { id: "u2", name: "Ada", image: null },
        { id: "u3", name: "Zed", image: null },
      ],
      [{ id: "system:github" }]
    );
    const body = await (await GET()).json();
    expect(body.actors).toEqual([
      { id: "u2", name: "Ada", image: null },
      { id: "system:github", name: "GitHub", image: null },
      { id: "u3", name: "Zed", image: null },
    ]);
  });

  it("GitHub alone is listed when no person acted", async () => {
    h.selectQueue.push([], [{ id: "system:github" }]);
    const body = await (await GET()).json();
    expect(body.actors).toEqual([
      { id: "system:github", name: "GitHub", image: null },
    ]);
  });
});
