import { getTableName, type SQL, type Table } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = {
  op: "update" | "delete";
  table: Table;
  set?: Record<string, unknown>;
  where?: SQL;
};

// `select` builds a real (connection-less) Drizzle query so it can sit inside
// `inArray(...)` as a subquery; update and delete record what they were asked
// to do, and `.returning()` answers from `h.returning`, one entry per call.
const h = vi.hoisted(() => ({
  calls: [] as Call[],
  returning: [] as unknown[][],
}));

vi.mock("@/lib/db", async () => {
  const { QueryBuilder } = await import("drizzle-orm/pg-core");
  const qb = new QueryBuilder();
  const write = (op: Call["op"]) => (table: Table) => {
    const call: Call = { op, table };
    h.calls.push(call);
    const chain: Record<string, unknown> = {
      set: (v: Record<string, unknown>) => {
        call.set = v;
        return chain;
      },
      where: (w: SQL) => {
        call.where = w;
        return chain;
      },
      returning: async () => h.returning.shift() ?? [],
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's thenable query builder
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve(undefined).then(resolve),
    };
    return chain;
  };
  const db = {
    select: (fields: never) => qb.select(fields),
    update: write("update"),
    delete: write("delete"),
    transaction: async (cb: (tx: unknown) => unknown) => cb(db),
  };
  return { db };
});

import { agent, taskAgentAssignee } from "@/db/schema";
import {
  endIdleSessions,
  purgeWritelessSessions,
  sweepAgentSessions,
} from "@/lib/agent-session-sweep";
import {
  SESSION_IDLE_END_MS,
  SESSION_PURGE_AFTER_MS,
  SESSION_SWEEP_BATCH,
  SESSION_SWEEP_MAX_BATCHES,
} from "@/lib/agent-limits";

const NOW = new Date("2026-12-05T12:00:00Z");
const dialect = new PgDialect();

const render = (where: SQL | undefined) => {
  if (!where) {
    throw new Error("no where clause");
  }
  return dialect.sqlToQuery(where);
};

// postgres-js rejects a raw Date parameter, so no bound value may be one.
const boundParams = (params: unknown[]) => {
  expect(params.some((p) => p instanceof Date)).toBe(false);
  return params;
};

const tableName = (c: Call) => getTableName(c.table);
const callsTo = (table: Table, op: Call["op"]) =>
  h.calls.filter((c) => c.table === table && c.op === op);

const ids = (n: number, prefix = "s") =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }));

beforeEach(() => {
  h.calls.length = 0;
  h.returning.length = 0;
});

describe("endIdleSessions", () => {
  it("ends sessions idle past 8 hours and clears their working rows", async () => {
    h.returning.push([{ id: "s1" }, { id: "s2" }]);

    const ended = await endIdleSessions(NOW);

    expect(ended).toBe(2);
    const [endCall] = callsTo(agent, "update");
    expect(endCall.set).toEqual({ endedAt: NOW, updatedAt: NOW });
    const q = render(endCall.where);
    expect(q.sql).toMatch(/"kind" = \$/);
    expect(q.sql).toMatch(/"ended_at" is null/);
    expect(q.sql).toMatch(/"last_seen_at" < \$/);
    expect(q.sql).toMatch(/limit \$/);
    const cutoff = new Date(NOW.getTime() - SESSION_IDLE_END_MS).toISOString();
    expect(boundParams(q.params)).toEqual([
      "session",
      cutoff,
      SESSION_SWEEP_BATCH,
      // The same conditions again on the update itself.
      "session",
      cutoff,
    ]);

    // Working state goes, the assignment row stays (it is updated, not deleted).
    expect(callsTo(taskAgentAssignee, "delete")).toHaveLength(0);
    const [workCall] = callsTo(taskAgentAssignee, "update");
    expect(workCall.set).toEqual({
      workingSince: null,
      note: null,
      updatedAt: NOW,
    });
    const wq = render(workCall.where);
    expect(wq.sql).toMatch(/"agent_id" in \(\$1, \$2\)/);
    expect(wq.params).toEqual(["s1", "s2"]);
  });

  it("re-checks the idle conditions on the update itself, so a session touched meanwhile is not ended", async () => {
    // After waiting on a row lock, an UPDATE only re-checks its own WHERE. A
    // session touched between the subquery snapshot and the update has a fresh
    // last_seen_at: the outer conditions are what keep it alive.
    h.returning.push([]);

    await endIdleSessions(NOW);

    const [endCall] = callsTo(agent, "update");
    const { sql: text } = render(endCall.where);
    const afterSubquery = text.slice(text.lastIndexOf("limit"));
    expect(afterSubquery).toContain('"kind" = $');
    expect(afterSubquery).toContain('"ended_at" is null');
    expect(afterSubquery).toContain('"last_seen_at" < $');
  });

  it("leaves assignee rows alone when no session ended", async () => {
    h.returning.push([]);

    expect(await endIdleSessions(NOW)).toBe(0);

    expect(callsTo(taskAgentAssignee, "update")).toHaveLength(0);
  });

  it("stops after a short batch", async () => {
    h.returning.push(ids(SESSION_SWEEP_BATCH), ids(7, "t"));

    const ended = await endIdleSessions(NOW);

    expect(ended).toBe(SESSION_SWEEP_BATCH + 7);
    expect(callsTo(agent, "update")).toHaveLength(2);
  });

  it("stops at 20 batches even when every batch is full", async () => {
    for (let i = 0; i < SESSION_SWEEP_MAX_BATCHES + 5; i++) {
      h.returning.push(ids(SESSION_SWEEP_BATCH));
    }

    const ended = await endIdleSessions(NOW);

    expect(SESSION_SWEEP_MAX_BATCHES).toBe(20);
    expect(callsTo(agent, "update")).toHaveLength(SESSION_SWEEP_MAX_BATCHES);
    expect(ended).toBe(SESSION_SWEEP_MAX_BATCHES * SESSION_SWEEP_BATCH);
  });

  it("only ever targets kind = session", async () => {
    h.returning.push([{ id: "s1" }]);

    await endIdleSessions(NOW);

    for (const c of callsTo(agent, "update")) {
      const q = render(c.where);
      expect(q.params).toContain("session");
      expect(q.params).not.toContain("agent");
    }
  });
});

describe("purgeWritelessSessions", () => {
  it("purges only write-less sessions", async () => {
    h.returning.push([{ id: "s1" }]);

    const purged = await purgeWritelessSessions(NOW);

    expect(purged).toBe(1);
    const [del] = callsTo(agent, "delete");
    const q = render(del.where);
    expect(q.sql).toMatch(/"kind" = \$/);
    expect(q.sql).toMatch(/"first_write_at" is null/);
    expect(q.sql).toContain(
      'coalesce("agent"."ended_at", "agent"."last_seen_at") < $2'
    );
    expect(q.sql).toMatch(/limit \$/);
    expect(boundParams(q.params)).toEqual([
      "session",
      new Date(NOW.getTime() - SESSION_PURGE_AFTER_MS).toISOString(),
      SESSION_SWEEP_BATCH,
      "session",
    ]);
  });

  it("re-checks that the session never wrote on the delete itself, so one that wrote meanwhile is kept", async () => {
    h.returning.push([]);

    await purgeWritelessSessions(NOW);

    const [del] = callsTo(agent, "delete");
    const { sql: text } = render(del.where);
    const afterSubquery = text.slice(text.lastIndexOf("limit"));
    expect(afterSubquery).toContain('"kind" = $');
    expect(afterSubquery).toContain('"first_write_at" is null');
  });

  it("keeps a write-less session that any history row or assignment points at", async () => {
    h.returning.push([]);

    await purgeWritelessSessions(NOW);

    const [del] = callsTo(agent, "delete");
    const { sql: text } = render(del.where);
    for (const [table, column] of [
      ["task_agent_assignee", "agent_id"],
      ["comment", "agent_id"],
      ["activity_log", "agent_id"],
      ["notification", "actor_agent_id"],
      ["task", "reporter_agent_id"],
    ]) {
      expect(text).toContain(
        `not exists (select 1 from "${table}" where "${table}"."${column}" = "agent"."id")`
      );
    }
    // The cheap filters on the agent row come first, so the index probes only
    // run for rows that already look purgeable.
    expect(text.indexOf('"first_write_at" is null')).toBeLessThan(
      text.indexOf("not exists")
    );
  });

  it("stops after a short batch", async () => {
    h.returning.push(ids(SESSION_SWEEP_BATCH), ids(3, "t"));

    const purged = await purgeWritelessSessions(NOW);

    expect(purged).toBe(SESSION_SWEEP_BATCH + 3);
    expect(callsTo(agent, "delete")).toHaveLength(2);
  });

  it("stops at 20 batches even when every batch is full", async () => {
    for (let i = 0; i < SESSION_SWEEP_MAX_BATCHES + 5; i++) {
      h.returning.push(ids(SESSION_SWEEP_BATCH));
    }

    const purged = await purgeWritelessSessions(NOW);

    expect(callsTo(agent, "delete")).toHaveLength(SESSION_SWEEP_MAX_BATCHES);
    expect(purged).toBe(SESSION_SWEEP_MAX_BATCHES * SESSION_SWEEP_BATCH);
  });

  it("never touches named agents", async () => {
    h.returning.push([{ id: "s1" }]);

    await purgeWritelessSessions(NOW);

    for (const c of callsTo(agent, "delete")) {
      const q = render(c.where);
      expect(q.params).toContain("session");
      expect(q.params).not.toContain("agent");
    }
  });
});

describe("sweepAgentSessions", () => {
  it("ends first, then purges, and reports the totals", async () => {
    // end: one full batch + one short; purge: one short.
    h.returning.push(ids(SESSION_SWEEP_BATCH), ids(2, "t"), ids(4, "p"));

    const stats = await sweepAgentSessions(NOW);

    expect(stats).toEqual({
      ended: SESSION_SWEEP_BATCH + 2,
      purged: 4,
      batches: 3,
    });
    const order = h.calls
      .filter((c) => tableName(c) === "agent")
      .map((c) => c.op);
    expect(order).toEqual(["update", "update", "delete"]);
  });

  it("reports zeros when there is nothing to do", async () => {
    expect(await sweepAgentSessions(NOW)).toEqual({
      ended: 0,
      purged: 0,
      batches: 0,
    });
  });

  it("defaults to the current time", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      await sweepAgentSessions();
    } finally {
      vi.useRealTimers();
    }
    const [endCall] = callsTo(agent, "update");
    expect(endCall.set?.endedAt).toEqual(NOW);
  });
});
