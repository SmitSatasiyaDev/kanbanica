import { getTableName } from "drizzle-orm";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The inbox list names the agent that acted (actorId stays the owner), and a
// deleted agent reads "Deleted agent". The two count queries join agent too,
// because the inbox search matches the agent's name.

const h = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  leftJoins: [] as unknown[][],
  wheres: [] as unknown[],
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: { getSession: vi.fn(async () => ({ user: { id: "owner-1" } })) },
  },
}));
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      const rows = h.selectQueue.shift() ?? [];
      const joins: unknown[] = [];
      h.leftJoins.push(joins);
      const chain: Record<string, unknown> = {};
      chain.leftJoin = (table: unknown) => {
        joins.push(table);
        return chain;
      };
      for (const m of ["from", "orderBy", "limit", "offset"]) {
        chain[m] = () => chain;
      }
      chain.where = (w: unknown) => {
        h.wheres.push(w);
        return chain;
      };
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's own thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(rows).then(resolve);
      return chain;
    }),
  },
}));

import { PgDialect } from "drizzle-orm/pg-core";
import { GET } from "@/app/api/me/notifications/route";
import { agent } from "@/db/schema";

const dialect = new PgDialect();
const render = (q: unknown) =>
  dialect.sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);

const base = {
  id: "n1",
  workspaceId: "ws-1",
  actorId: "owner-1",
  triggerType: "task_assigned",
  entityType: "TASK",
  entityId: "t1",
  title: "x",
  body: null,
  isRead: false,
  readAt: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  actorName: "Olivia Owner",
  actorImage: null,
  actorAgentId: null,
  actorAgentName: null,
  actorAgentImage: null,
  workspaceName: "WS",
  workspaceIcon: null,
};

function get() {
  return GET(new NextRequest("http://localhost/api/me/notifications"));
}

beforeEach(() => {
  h.selectQueue.length = 0;
  h.leftJoins.length = 0;
  h.wheres.length = 0;
});

describe("GET /api/me/notifications — agent actors", () => {
  it("an agent's notification carries actorType agent and the agent fields", async () => {
    h.selectQueue.push(
      [
        {
          ...base,
          actorAgentId: "ag-1",
          actorAgentName: "Triage bot",
          actorAgentImage: "avatars/agents/ag-1/x.webp",
        },
      ],
      [{ count: 1 }],
      [{ count: 1 }]
    );

    const body = await (await get()).json();

    expect(body.notifications[0]).toMatchObject({
      actorId: "owner-1",
      actorName: "Olivia Owner",
      actorType: "agent",
      actorAgentId: "ag-1",
      actorAgentName: "Triage bot",
      actorAgentImage: "avatars/agents/ag-1/x.webp",
    });
  });

  it("a deleted agent's notification reads Deleted agent", async () => {
    h.selectQueue.push(
      [{ ...base, actorAgentId: "ag-gone" }],
      [{ count: 1 }],
      [{ count: 1 }]
    );

    const body = await (await get()).json();

    expect(body.notifications[0]).toMatchObject({
      actorType: "agent",
      actorAgentId: "ag-gone",
      actorAgentName: "Deleted agent",
      actorAgentImage: null,
    });
  });

  it("a human's notification has actorType human and null agent fields", async () => {
    h.selectQueue.push([base], [{ count: 0 }], [{ count: 1 }]);

    const body = await (await get()).json();

    expect(body.notifications[0]).toMatchObject({
      actorType: "human",
      actorAgentId: null,
      actorAgentName: null,
      actorAgentImage: null,
    });
    expect(body).toMatchObject({ unreadCount: 0, totalCount: 1, page: 1 });
  });

  it("a system actor reads actorType system and name GitHub", async () => {
    // system:github is no user row, so the left join finds no name.
    h.selectQueue.push(
      [{ ...base, actorId: "system:github", actorName: null }],
      [{ count: 1 }],
      [{ count: 1 }]
    );

    const body = await (await get()).json();

    expect(body.notifications[0]).toMatchObject({
      actorId: "system:github",
      actorType: "system",
      actorName: "GitHub",
      actorImage: null,
      actorAgentId: null,
    });
  });

  it("a person's name and image are kept for a human actor", async () => {
    h.selectQueue.push([base], [{ count: 0 }], [{ count: 1 }]);
    const body = await (await get()).json();
    expect(body.notifications[0]).toMatchObject({
      actorType: "human",
      actorName: "Olivia Owner",
    });
  });

  it("a session's notification carries actorAgentVia", async () => {
    h.selectQueue.push(
      [
        {
          ...base,
          actorAgentId: "s-1",
          actorAgentName: "Claude Code · 3fa2",
          actorAgentParentId: "ag-1",
          actorAgentParentName: "Triage bot",
        },
        {
          ...base,
          id: "n2",
          actorAgentId: "s-2",
          actorAgentName: "Claude Code laptop · 9c1d",
          actorAgentParentId: null,
          actorAgentParentName: null,
        },
        {
          ...base,
          id: "n3",
          actorAgentId: "s-3",
          actorAgentName: "Claude Code · 77aa",
          actorAgentParentId: "ag-gone",
          actorAgentParentName: null,
        },
        { ...base, id: "n4" },
      ],
      [{ count: 4 }],
      [{ count: 4 }]
    );

    const body = await (await get()).json();

    expect(
      body.notifications.map(
        (n: { actorAgentVia: string | null }) => n.actorAgentVia
      )
    ).toEqual(["Triage bot", null, "Deleted agent", null]);
    // The parent columns are a join detail, not part of the payload.
    expect(body.notifications[0]).not.toHaveProperty("actorAgentParentId");
    expect(body.notifications[0]).not.toHaveProperty("actorAgentParentName");
  });

  it("joins agent on the list query and on both count queries", async () => {
    h.selectQueue.push([base], [{ count: 0 }], [{ count: 1 }]);

    await get();

    expect(h.leftJoins).toHaveLength(3);
    // The search reaches into agent.name, so the counts need the same join.
    expect(h.leftJoins[0]).toContain(agent);
    // The session's named agent is one more join, on an alias of agent.
    expect(h.leftJoins[0].map((t) => getTableName(t as never))).toContain(
      "parent_agent"
    );
    expect(h.leftJoins[1]).toContain(agent);
    expect(h.leftJoins[2]).toContain(agent);
  });

  it("the search matches the agent's name in the list and both counts", async () => {
    h.selectQueue.push([base], [{ count: 0 }], [{ count: 1 }]);

    await GET(
      new NextRequest("http://localhost/api/me/notifications?q=triage")
    );

    expect(h.wheres).toHaveLength(3);
    for (const where of h.wheres) {
      const rendered = render(where);
      expect(rendered.sql).toContain('"agent"."name" ilike');
      expect(rendered.params).toContain("%triage%");
    }
  });

  it("adds no agent-name condition without a search", async () => {
    h.selectQueue.push([base], [{ count: 0 }], [{ count: 1 }]);

    await get();

    for (const where of h.wheres) {
      expect(render(where).sql).not.toContain('"agent"."name"');
    }
  });
});
