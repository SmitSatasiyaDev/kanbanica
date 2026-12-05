import type { SQL, Table } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { agent, taskAgentAssignee } from "@/db/schema";
import {
  clearOwnedAgentClaims,
  endOwnedSessions,
} from "@/lib/agent-owner-cleanup";

type Update = {
  table: Table;
  set?: Record<string, unknown>;
  where?: SQL;
  returning?: Record<string, unknown>;
};

// A transaction that records what was updated; nothing is evaluated.
// `returned` is what `.returning()` hands back for every update.
function recorder(returned: unknown[] = []) {
  const updates: Update[] = [];
  const tx = {
    update: (table: Table) => {
      const call: Update = { table };
      updates.push(call);
      const chain = {
        set: (v: Record<string, unknown>) => {
          call.set = v;
          return chain;
        },
        where: (w: SQL) => {
          call.where = w;
          return Object.assign(Promise.resolve(), {
            returning: (cols: Record<string, unknown>) => {
              call.returning = cols;
              return Promise.resolve(returned);
            },
          });
        },
      };
      return chain;
    },
  };
  return { tx: tx as never, updates };
}

const dialect = new PgDialect();
const render = (where: SQL | undefined) => {
  if (!where) {
    throw new Error("no where clause");
  }
  return dialect.sqlToQuery(where);
};
const NOW = new Date("2026-12-05T12:00:00Z");

describe("clearOwnedAgentClaims", () => {
  it("clears working state, never the assignment, for every agent the user owns", async () => {
    const { tx, updates } = recorder();
    await clearOwnedAgentClaims(tx, "u1", NOW);

    expect(updates).toHaveLength(1);
    expect(updates[0].table).toBe(taskAgentAssignee);
    expect(updates[0].set).toEqual({
      workingSince: null,
      note: null,
      updatedAt: NOW,
    });
    const q = render(updates[0].where);
    expect(q.sql).toContain('"working_since" is not null');
    expect(q.sql).toContain(
      '"agent_id" in (select "id" from "agent" where "agent"."owner_user_id" = $1)'
    );
    expect(q.sql).not.toContain('"workspace_id"');
    expect(q.params).toEqual(["u1"]);
  });

  it("limits the update to one workspace when given one", async () => {
    const { tx, updates } = recorder();
    await clearOwnedAgentClaims(tx, "u1", NOW, "ws-1");

    const q = render(updates[0].where);
    expect(q.sql).toContain('"task_agent_assignee"."workspace_id" = $');
    expect(q.params).toEqual(["ws-1", "u1"]);
  });

  it("returns each workspace whose claims it cleared, once", async () => {
    const { tx, updates } = recorder([
      { workspaceId: "ws-1" },
      { workspaceId: "ws-2" },
      { workspaceId: "ws-1" },
    ]);
    const ids = await clearOwnedAgentClaims(tx, "u1", NOW);

    expect(ids).toEqual(["ws-1", "ws-2"]);
    expect(updates[0].returning).toEqual({
      workspaceId: taskAgentAssignee.workspaceId,
    });
  });

  it("returns nothing when no claim was live", async () => {
    const { tx } = recorder([]);
    expect(await clearOwnedAgentClaims(tx, "u1", NOW)).toEqual([]);
  });
});

describe("endOwnedSessions", () => {
  it("ends only the user's sessions that are still active", async () => {
    const { tx, updates } = recorder();
    await endOwnedSessions(tx, "u1", NOW);

    expect(updates).toHaveLength(1);
    expect(updates[0].table).toBe(agent);
    expect(updates[0].set).toEqual({ endedAt: NOW, updatedAt: NOW });
    const q = render(updates[0].where);
    expect(q.sql).toContain('"owner_user_id" = $');
    expect(q.sql).toContain('"kind" = $');
    expect(q.sql).toContain('"ended_at" is null');
    // Named agents are never ended.
    expect(q.params).toEqual(["u1", "session"]);
  });
});
