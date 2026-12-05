import { beforeEach, describe, expect, it, vi } from "vitest";

// The project activity feed and the workspace overview's Recent Activity both
// show who acted. Each reads the activity row's `agent_id` and must LEFT JOIN
// `agent` to get the name and image, or an agent's rows would show no agent.

type Query = {
  fields: Record<string, unknown>;
  from: unknown;
  leftJoins: unknown[];
  innerJoins: unknown[];
};

const h = vi.hoisted(() => ({
  queries: [] as Query[],
  // Rows returned for the query that selects the actor agent columns.
  activityRows: [] as unknown[],
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => unknown) => fn,
}));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn(async () => ({ user: { id: "u1" } })) } },
}));
vi.mock("@/lib/permissions", () => ({
  canAccessSpace: vi.fn(async () => true),
  getAccessibleSpaceIds: vi.fn(async () => ["sp-1"]),
}));
vi.mock("@/lib/user-timezone", () => ({
  getUserTimezone: vi.fn(async () => "UTC"),
}));
vi.mock("@/lib/db", () => {
  const select = (fields: Record<string, unknown>) => {
    const query: Query = {
      fields,
      from: undefined,
      leftJoins: [],
      innerJoins: [],
    };
    h.queries.push(query);
    const chain: Record<string, unknown> = {};
    chain.from = (table: unknown) => {
      query.from = table;
      return chain;
    };
    chain.leftJoin = (table: unknown) => {
      query.leftJoins.push(table);
      return chain;
    };
    chain.innerJoin = (table: unknown) => {
      query.innerJoins.push(table);
      return chain;
    };
    for (const m of ["where", "orderBy", "limit", "groupBy"]) {
      chain[m] = () => chain;
    }
    // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve("actorAgentName" in fields ? h.activityRows : []).then(
        resolve
      );
    return chain;
  };
  const insert = () => ({
    values: () => ({ onConflictDoNothing: async () => undefined }),
  });
  return { db: { select, insert } };
});

import { getSpaceActivity } from "@/app/actions/space-activity";
import { getWorkspaceOverview } from "@/app/actions/workspace-overview";
import { agent } from "@/db/schema";

const activityRow = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  taskId: "t1",
  taskTitle: "Task",
  taskSeq: 1,
  listId: "l1",
  listName: "List",
  spaceId: "sp-1",
  spaceName: "Space",
  eventType: "title_changed",
  meta: {},
  createdAt: new Date("2026-01-01T00:00:00Z"),
  actorName: "Dana",
  actorEmail: "dana@example.com",
  actorImage: null,
  actorAgentId: null,
  actorAgentName: null,
  actorAgentImage: null,
  ...over,
});

const activityQuery = () =>
  h.queries.find((q) => "actorAgentName" in q.fields);

beforeEach(() => {
  h.queries.length = 0;
  h.activityRows = [];
});

describe("getSpaceActivity agent join", () => {
  it("left joins agent on the activity query and selects its columns", async () => {
    await getSpaceActivity("ws-1", "sp-1");

    const query = activityQuery();
    expect(query?.leftJoins).toContain(agent);
    expect(query?.innerJoins).not.toContain(agent);
    expect(query?.fields).toMatchObject({
      actorAgentId: expect.anything(),
      actorAgentName: agent.name,
      actorAgentImage: agent.image,
    });
  });

  it("an agent's row keeps the agent fields, a deleted agent reads Deleted agent", async () => {
    h.activityRows = [
      activityRow({
        id: "a1",
        actorAgentId: "ag1",
        actorAgentName: "Release Bot",
        actorAgentImage: "avatars/agents/ag1/a.webp",
      }),
      activityRow({ id: "a2", actorAgentId: "ag-gone" }),
      activityRow({ id: "a3" }),
    ];

    const res = await getSpaceActivity("ws-1", "sp-1");
    if ("error" in res) {
      throw new Error(res.error);
    }

    expect(res.entries[0]).toMatchObject({
      actorAgentId: "ag1",
      actorAgentName: "Release Bot",
      actorName: "Dana",
    });
    expect(res.entries[1]).toMatchObject({
      actorAgentId: "ag-gone",
      actorAgentName: "Deleted agent",
      actorAgentImage: null,
    });
    expect(res.entries[2]).toMatchObject({
      actorAgentId: null,
      actorAgentName: null,
    });
  });
});

describe("getWorkspaceOverview agent join", () => {
  it("left joins agent on the recent activity query and maps the agent fields", async () => {
    // Every other overview query returns no rows; only the activity query
    // (the one that selects the actor agent columns) gets data.
    h.activityRows = [
      activityRow({
        actorAgentId: "ag1",
        actorAgentName: "Release Bot",
        actorAgentImage: null,
      }),
      activityRow({ id: "a2", actorAgentId: "ag-gone" }),
    ];

    const res = await getWorkspaceOverview("ws-1");
    if ("error" in res) {
      throw new Error(res.error);
    }

    const query = activityQuery();
    expect(query?.leftJoins).toContain(agent);
    expect(query?.fields).toMatchObject({
      actorAgentName: agent.name,
      actorAgentImage: agent.image,
    });
    expect(res.recentActivity[0]).toMatchObject({
      actorAgentId: "ag1",
      actorAgentName: "Release Bot",
    });
    expect(res.recentActivity[1]).toMatchObject({
      actorAgentId: "ag-gone",
      actorAgentName: "Deleted agent",
    });
  });
});
