import { getTableName, type Table } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  consumeRateLimits: vi.fn(),
  refreshWorkspace: vi.fn(),
  lt: vi.fn(),
  isNull: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  env: { APP_SECRET: "test-app-secret-0123456789abcdef0123" },
}));
vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/rate-limit-db", () => ({
  consumeRateLimits: h.consumeRateLimits,
}));
vi.mock("@/lib/realtime/refresh", () => ({
  refreshWorkspace: h.refreshWorkspace,
}));
// Record the conditions the lib builds; the real builders still run. The db
// mock never evaluates WHERE, so the touch throttle is asserted on `lt`.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.lt.mockImplementation(actual.lt);
  h.isNull.mockImplementation(actual.isNull);
  return { ...actual, lt: h.lt, isNull: h.isNull };
});

import { agent, taskAgentAssignee } from "@/db/schema";
import { db } from "@/lib/db";
import {
  defaultSessionName,
  endConnectionSession,
  findConnectionSession,
  markSessionWrite,
  newConnectionId,
  SESSION_LABEL_ERROR,
  SESSION_NAME_ERROR,
  SESSION_UNAVAILABLE_ERROR,
  startNamedSession,
  verifyConnectionId,
  withConnectionSession,
} from "@/lib/agent-sessions";
import {
  SESSION_IDLE_END_MS,
  SESSION_TOUCH_THROTTLE_MS,
  SESSIONS_PER_USER_PER_HOUR,
} from "@/lib/agent-limits";
import type { Actor } from "@/lib/services/actor";
import { dbState } from "@/test/authz-mock";

// Bidirectional and direction marks that can disguise a name.
const RLO = String.fromCodePoint(0x20_2e);
const LRE = String.fromCodePoint(0x20_2a);
const LRI = String.fromCodePoint(0x20_66);
const RLM = String.fromCodePoint(0x20_0f);
const ALM = String.fromCodePoint(0x06_1c);

const NOW = new Date("2026-12-05T12:00:00Z");
const UUID = "3fa2c1d4-0b7e-4c52-9a11-5e6f7a8b9c0d";

const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: "u1",
  name: "Dana",
  email: "dana@example.com",
  source: "mcp",
  tokenId: "tok1",
  tokenName: "Claude Code laptop",
  scope: "write",
  workspaceId: null,
  ...over,
});

const withSession = (
  over: Partial<NonNullable<Actor["session"]>> = {}
): Actor =>
  actor({
    session: {
      id: "se1",
      name: "Claude Code laptop · 3fa2",
      label: null,
      parentAgentId: null,
      hasWritten: false,
      ...over,
    },
  });

const sessionRow = (over: Record<string, unknown> = {}) => ({
  id: "se1",
  name: "Claude Code laptop · 3fa2",
  label: null,
  parentAgentId: null,
  tokenId: "tok1",
  connectionId: UUID,
  workspaceId: null,
  ownerUserId: "u1",
  scope: "write",
  lastSeenAt: new Date(NOW.getTime() - 5 * 60_000),
  firstWriteAt: null,
  ...over,
});

const tableOf = (w: { table: unknown }) => getTableName(w.table as Table);
const writesTo = (op: string, table: Table) =>
  dbState.writes.filter((w) => w.op === op && w.table === table);
const valuesOf = (w: { args: unknown[] }) =>
  w.args[w.args.indexOf("values") + 1] as Record<string, unknown>;
const setOf = (w: { args: unknown[] }) =>
  w.args[w.args.indexOf("set") + 1] as Record<string, unknown>;

// Lets the fire-and-forget touch settle.
const flush = () => new Promise((r) => setTimeout(r, 0));

// The shared db mock's `.returning()` resolves []. This stands in for the rows
// a real database returns (an insert that won, an update that matched).
function returningRows(op: "insert" | "update", rows: unknown[]) {
  const fn = vi.mocked(db[op]);
  const base = fn.getMockImplementation() as unknown as (
    ...args: unknown[]
  ) => Record<string, unknown>;
  fn.mockImplementation(((...args: unknown[]) => {
    const chain = base(...args);
    const original = chain.returning as (...a: unknown[]) => unknown;
    chain.returning = (...a: unknown[]) => {
      original(...a);
      return Promise.resolve(rows);
    };
    return chain;
  }) as never);
}

beforeEach(() => {
  dbState.reset();
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  h.consumeRateLimits.mockImplementation(
    async (checks: { key: string }[]) =>
      checks.map((c) => ({ key: c.key, ok: true, retryAfter: 0 }))
  );
});

describe("connection ids", () => {
  it("newConnectionId round-trips through verifyConnectionId for the same token", () => {
    const id = newConnectionId("tok1");
    expect(id).toMatch(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{22}$/);
    expect(verifyConnectionId(id, "tok1")).toBe(id.split(".")[0]);
  });

  it("verifyConnectionId rejects another token's id and a bad signature", () => {
    const id = newConnectionId("tok1");
    expect(verifyConnectionId(id, "tok2")).toBeNull();

    const [uuid, sig] = id.split(".");
    const flipped = sig.startsWith("A") ? `B${sig.slice(1)}` : `A${sig.slice(1)}`;
    expect(verifyConnectionId(`${uuid}.${flipped}`, "tok1")).toBeNull();
    // A made-up uuid with a real-looking signature.
    expect(verifyConnectionId(`${UUID}.${sig}`, "tok1")).toBeNull();
  });

  it("rejects null, malformed values and values over 100 characters", () => {
    expect(verifyConnectionId(null, "tok1")).toBeNull();
    expect(verifyConnectionId("", "tok1")).toBeNull();
    expect(verifyConnectionId("no-dot", "tok1")).toBeNull();
    expect(verifyConnectionId(`${UUID}.`, "tok1")).toBeNull();
    expect(verifyConnectionId(`${UUID}.a.b`, "tok1")).toBeNull();
    const id = newConnectionId("tok1");
    expect(verifyConnectionId(`${id}${"a".repeat(100)}`, "tok1")).toBeNull();
  });
});

describe("defaultSessionName", () => {
  it("is the token name plus the first four characters of the connection", () => {
    expect(defaultSessionName(actor(), UUID)).toBe("Claude Code laptop · 3fa2");
  });

  it("uses the named agent's name for an agent token", () => {
    const a = actor({
      agent: {
        id: "ag1",
        name: "Release Bot",
        image: null,
        workspaceId: "w1",
        grants: {},
      },
    });
    expect(defaultSessionName(a, UUID)).toBe("Release Bot · 3fa2");
  });

  it("cleans the base, so a token or agent name cannot carry hidden characters", () => {
    const hidden = `Claude${String.fromCodePoint(0x20_0b)} ${RLO}Code\u0000`;
    expect(defaultSessionName(actor({ tokenName: hidden }), UUID)).toBe(
      "Claude Code · 3fa2"
    );
    // A base of only hidden characters falls back like an empty one.
    expect(
      defaultSessionName(actor({ tokenName: `${RLO}\u0000` }), UUID)
    ).toBe("MCP session · 3fa2");
  });

  it("falls back to MCP session and stays within 60 characters", () => {
    expect(defaultSessionName(actor({ tokenName: undefined }), UUID)).toBe(
      "MCP session · 3fa2"
    );
    const long = defaultSessionName(actor({ tokenName: "x".repeat(200) }), UUID);
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith(" · 3fa2")).toBe(true);
  });
});

describe("withConnectionSession", () => {
  it("returns the actor unchanged when there is no token", async () => {
    const a = actor({ tokenId: undefined });
    expect(await withConnectionSession(a, UUID, NOW)).toBe(a);
    expect(dbState.selectLog).toHaveLength(0);
  });

  it("reuses the active session and throttles the touch", async () => {
    dbState.selectQueue.push([
      sessionRow({ lastSeenAt: new Date(NOW.getTime() - 5 * 60_000) }),
    ]);
    const res = await withConnectionSession(actor(), UUID, NOW);
    expect(res.session).toEqual({
      id: "se1",
      name: "Claude Code laptop · 3fa2",
      label: null,
      parentAgentId: null,
      hasWritten: false,
    });
    expect(dbState.selectLog).toHaveLength(1);
    expect(writesTo("insert", agent)).toHaveLength(0);
    await flush();
    const touches = writesTo("update", agent);
    expect(touches).toHaveLength(1);
    expect(setOf(touches[0])).toEqual({ lastSeenAt: NOW, updatedAt: NOW });
    // The WHERE itself carries the throttle, so racing requests write once.
    expect(h.lt).toHaveBeenCalledWith(
      agent.lastSeenAt,
      new Date(NOW.getTime() - SESSION_TOUCH_THROTTLE_MS)
    );
  });

  it("does not touch a session seen within the last minute", async () => {
    dbState.selectQueue.push([
      sessionRow({ lastSeenAt: new Date(NOW.getTime() - 10_000) }),
    ]);
    const res = await withConnectionSession(actor(), UUID, NOW);
    expect(res.session?.id).toBe("se1");
    await flush();
    expect(writesTo("update", agent)).toHaveLength(0);
  });

  it("reports hasWritten once the session has a first write", async () => {
    dbState.selectQueue.push([
      sessionRow({
        firstWriteAt: new Date("2026-12-05T11:00:00Z"),
        label: "Fixing tests",
      }),
    ]);
    const res = await withConnectionSession(actor(), UUID, NOW);
    expect(res.session).toMatchObject({ hasWritten: true, label: "Fixing tests" });
  });

  it("creates a session named after the token", async () => {
    dbState.selectQueue.push([]);
    returningRows("insert", [{ id: "won" }]);
    const a = actor();
    const res = await withConnectionSession(a, UUID, NOW);

    expect(h.consumeRateLimits).toHaveBeenCalledWith([
      {
        key: "mcp:session:u1",
        limit: SESSIONS_PER_USER_PER_HOUR,
        windowMs: 3_600_000,
      },
    ]);
    const inserts = writesTo("insert", agent);
    expect(inserts).toHaveLength(1);
    const values = valuesOf(inserts[0]);
    expect(values).toMatchObject({
      kind: "session",
      workspaceId: null,
      ownerUserId: "u1",
      name: "Claude Code laptop · 3fa2",
      image: null,
      scope: "write",
      parentAgentId: null,
      tokenId: "tok1",
      connectionId: UUID,
      lastSeenAt: NOW,
    });
    expect(typeof values.id).toBe("string");
    expect(res).toEqual({
      ...a,
      session: {
        id: values.id,
        name: "Claude Code laptop · 3fa2",
        label: null,
        parentAgentId: null,
        hasWritten: false,
      },
    });
    expect(res.workspaceId).toBeNull();
  });

  it("creates a session named after the named agent, copying parent, scope and workspace", async () => {
    dbState.selectQueue.push([]);
    returningRows("insert", [{ id: "won" }]);
    const a = actor({
      scope: "read",
      workspaceId: "w1",
      agent: {
        id: "ag1",
        name: "Release Bot",
        image: null,
        workspaceId: "w1",
        grants: { s1: "edit" },
      },
    });
    const res = await withConnectionSession(a, UUID, NOW);
    const values = valuesOf(writesTo("insert", agent)[0]);
    expect(values).toMatchObject({
      kind: "session",
      workspaceId: "w1",
      scope: "read",
      parentAgentId: "ag1",
      name: "Release Bot · 3fa2",
    });
    expect(res.session).toMatchObject({
      name: "Release Bot · 3fa2",
      parentAgentId: "ag1",
    });
    // Access is unchanged: the actor keeps the agent and its grants.
    expect(res.agent).toBe(a.agent);
    expect(res.workspaceId).toBe("w1");
  });

  it("ends an idle session, clears its working rows and creates a new one", async () => {
    dbState.selectQueue.push(
      [
        sessionRow({
          lastSeenAt: new Date(NOW.getTime() - SESSION_IDLE_END_MS - 1000),
        }),
      ],
      [{ workspaceId: "w1" }]
    );
    returningRows("insert", [{ id: "won" }]);
    const res = await withConnectionSession(actor(), UUID, NOW);

    const ended = writesTo("update", agent);
    expect(ended).toHaveLength(1);
    expect(setOf(ended[0])).toEqual({ endedAt: NOW, updatedAt: NOW });

    const cleared = writesTo("update", taskAgentAssignee);
    expect(cleared).toHaveLength(1);
    expect(setOf(cleared[0])).toMatchObject({
      workingSince: null,
      note: null,
      updatedAt: NOW,
    });

    const inserts = writesTo("insert", agent);
    expect(inserts).toHaveLength(1);
    expect(valuesOf(inserts[0]).id).not.toBe("se1");
    expect(res.session?.id).toBe(valuesOf(inserts[0]).id);
    expect(res.session?.hasWritten).toBe(false);
    // The ended row is not touched as well.
    expect(writesTo("update", agent)).toHaveLength(1);
  });

  it("over the hourly limit the actor is returned unchanged", async () => {
    dbState.selectQueue.push([]);
    h.consumeRateLimits.mockResolvedValue([
      { key: "mcp:session:u1", ok: false, retryAfter: 30 },
    ]);
    const a = actor();
    expect(await withConnectionSession(a, UUID, NOW)).toBe(a);
    expect(writesTo("insert", agent)).toHaveLength(0);
  });

  it("with the limiter down the actor is returned unchanged", async () => {
    dbState.selectQueue.push([]);
    h.consumeRateLimits.mockRejectedValue(new Error("db down"));
    const a = actor();
    expect(await withConnectionSession(a, UUID, NOW)).toBe(a);
    expect(writesTo("insert", agent)).toHaveLength(0);
  });

  it("checks the hourly limit only when it is about to insert", async () => {
    dbState.selectQueue.push([sessionRow()]);
    await withConnectionSession(actor(), UUID, NOW);
    expect(h.consumeRateLimits).not.toHaveBeenCalled();
  });

  it("inserts with ON CONFLICT DO NOTHING so a parallel first call cannot add a second row", async () => {
    dbState.selectQueue.push([]);
    returningRows("insert", [{ id: "won" }]);
    await withConnectionSession(actor(), UUID, NOW);
    const [insert] = writesTo("insert", agent);
    expect(insert.args).toContain("onConflictDoNothing");
  });

  // A tiny in-memory stand-in for the unique index on active (token_id,
  // connection_id): the first insert wins, later ones match nothing.
  function fakeUniqueTable() {
    const store: SessionStoreRow[] = [];
    type SessionStoreRow = ReturnType<typeof sessionRow>;
    vi.mocked(db.select).mockImplementation((() => {
      const chain: Record<string, unknown> = {};
      for (const m of ["from", "where", "orderBy", "limit"]) {
        chain[m] = () => chain;
      }
      // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's thenable query builder
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve([...store]).then(resolve);
      return chain;
    }) as never);
    vi.mocked(db.insert).mockImplementation((() => {
      let values: Record<string, unknown> = {};
      const chain: Record<string, unknown> = {};
      chain.values = (v: Record<string, unknown>) => {
        values = v;
        return chain;
      };
      chain.onConflictDoNothing = () => chain;
      chain.returning = async () => {
        if (store.length > 0) {
          return [];
        }
        store.push(
          sessionRow({
            id: values.id,
            name: values.name,
            lastSeenAt: values.lastSeenAt,
          })
        );
        return [{ id: values.id }];
      };
      return chain;
    }) as never);
    return store;
  }

  it("two parallel first calls of one connection end up with one row and the same session", async () => {
    const store = fakeUniqueTable();
    const [a, b] = await Promise.all([
      withConnectionSession(actor(), UUID, NOW),
      withConnectionSession(actor(), UUID, NOW),
    ]);
    expect(store).toHaveLength(1);
    expect(a.session?.id).toBe(store[0].id);
    expect(b.session?.id).toBe(store[0].id);
    expect(a.session?.name).toBe(b.session?.name);
  });

  it("throws when the lookup fails, so the caller can fail closed", async () => {
    vi.mocked(db.select).mockImplementation((() => {
      throw new Error("db down");
    }) as never);
    await expect(withConnectionSession(actor(), UUID, NOW)).rejects.toThrow(
      "db down"
    );
  });

  it("throws when the insert fails", async () => {
    dbState.selectQueue.push([]);
    vi.mocked(db.insert).mockImplementation((() => {
      throw new Error("db down");
    }) as never);
    await expect(withConnectionSession(actor(), UUID, NOW)).rejects.toThrow(
      "db down"
    );
  });

  it("throws when a lost insert race leaves no row to reuse", async () => {
    dbState.selectQueue.push([], []);
    // The insert matches nothing (conflict) and the re-select finds nothing.
    await expect(withConnectionSession(actor(), UUID, NOW)).rejects.toThrow();
  });
});

describe("findConnectionSession", () => {
  it("returns the actor with the active session and writes nothing", async () => {
    dbState.selectQueue.push([
      sessionRow({ firstWriteAt: new Date("2026-12-05T11:00:00Z") }),
    ]);
    const res = await findConnectionSession(actor(), UUID);
    expect(res.session).toMatchObject({ id: "se1", hasWritten: true });
    expect(dbState.writes).toHaveLength(0);
    expect(h.consumeRateLimits).not.toHaveBeenCalled();
  });

  it("returns the actor unchanged, with no insert and no rate limit, when there is none", async () => {
    dbState.selectQueue.push([]);
    const a = actor();
    expect(await findConnectionSession(a, UUID)).toBe(a);
    expect(dbState.writes).toHaveLength(0);
    expect(h.consumeRateLimits).not.toHaveBeenCalled();
  });

  it("returns an idle but still active session so it can be ended, and does not touch it", async () => {
    dbState.selectQueue.push([
      sessionRow({
        lastSeenAt: new Date(NOW.getTime() - SESSION_IDLE_END_MS - 1000),
      }),
    ]);
    const res = await findConnectionSession(actor(), UUID);
    expect(res.session?.id).toBe("se1");
    await flush();
    expect(dbState.writes).toHaveLength(0);
  });

  it("returns the actor unchanged without a token", async () => {
    const a = actor({ tokenId: undefined });
    expect(await findConnectionSession(a, UUID)).toBe(a);
    expect(dbState.selectLog).toHaveLength(0);
  });
});

describe("startNamedSession", () => {
  it("refuses without a session", async () => {
    expect(await startNamedSession(actor(), { name: "Fix" }, NOW)).toEqual({
      error: SESSION_UNAVAILABLE_ERROR,
    });
    expect(dbState.writes).toHaveLength(0);
  });

  it("refuses a 61-character name and a 201-character label", async () => {
    expect(
      await startNamedSession(withSession(), { name: "x".repeat(61) }, NOW)
    ).toEqual({ error: SESSION_NAME_ERROR });
    expect(
      await startNamedSession(withSession(), { name: "   " }, NOW)
    ).toEqual({ error: SESSION_NAME_ERROR });
    expect(
      await startNamedSession(withSession(), { label: "y".repeat(201) }, NOW)
    ).toEqual({ error: SESSION_LABEL_ERROR });
    expect(dbState.writes).toHaveLength(0);
  });

  it("renames in place before any write", async () => {
    returningRows("update", [{ id: "se1" }]);
    const res = await startNamedSession(
      withSession({ hasWritten: false }),
      { name: "  Fix login bug ", label: " Reproducing it " },
      NOW
    );
    expect(res).toEqual({
      ok: true,
      sessionId: "se1",
      name: "Fix login bug",
      label: "Reproducing it",
      renamed: true,
    });
    const updates = writesTo("update", agent);
    expect(updates).toHaveLength(1);
    expect(setOf(updates[0])).toEqual({
      name: "Fix login bug",
      label: "Reproducing it",
      updatedAt: NOW,
    });
    expect(writesTo("insert", agent)).toHaveLength(0);
    // Only a session that has not written is renamed in place.
    expect(h.isNull).toHaveBeenCalledWith(agent.firstWriteAt);
  });

  it("falls through to end-and-restart when a concurrent write got in first", async () => {
    // The update matches no row: first_write_at was set after the route read
    // the session, so the in-place rename is refused and history is kept.
    returningRows("insert", [{ id: "new" }]);
    dbState.selectQueue.push(
      [sessionRow({ firstWriteAt: new Date("2026-12-05T11:59:59Z") })],
      []
    );
    const res = await startNamedSession(
      withSession({ hasWritten: false }),
      { name: "Fix login bug" },
      NOW
    );
    expect(res).toMatchObject({
      ok: true,
      name: "Fix login bug",
      renamed: false,
    });
    if (!("sessionId" in res)) {
      throw new Error("expected a session");
    }
    expect(res.sessionId).not.toBe("se1");
    const inserts = writesTo("insert", agent);
    expect(inserts).toHaveLength(1);
    expect(valuesOf(inserts[0])).toMatchObject({
      name: "Fix login bug",
      connectionId: UUID,
    });
    // The old row was ended, not renamed.
    expect(
      writesTo("update", agent).map(setOf).find((s) => "name" in s)
    ).toMatchObject({ name: "Fix login bug" });
    expect(
      writesTo("update", agent).map(setOf)
    ).toContainEqual({ endedAt: NOW, updatedAt: NOW });
  });

  it("strips control and bidi characters and collapses whitespace in the name and label", async () => {
    returningRows("update", [{ id: "se1" }]);
    const res = await startNamedSession(
      withSession(),
      {
        name: `${RLO}fix\u0000  the\t\nlogin${LRI} bug${RLM} `,
        label: `  step${LRE}  one\u0007\r\n two${ALM} `,
      },
      NOW
    );
    expect(res).toMatchObject({
      ok: true,
      name: "fix the login bug",
      label: "step one two",
    });
    expect(setOf(writesTo("update", agent)[0])).toMatchObject({
      name: "fix the login bug",
      label: "step one two",
    });
  });

  it("strips zero-width characters, so a hidden one cannot make a name look like another", async () => {
    returningRows("update", [{ id: "se1" }]);
    const zeroWidth = [0x20_0b, 0x20_60, 0xfe_ff]
      .map((cp) => String.fromCodePoint(cp))
      .join("");
    const res = await startNamedSession(
      withSession(),
      { name: `Al${zeroWidth}ice`, label: `${zeroWidth}Docs${zeroWidth}` },
      NOW
    );
    expect(res).toMatchObject({ ok: true, name: "Alice", label: "Docs" });
  });

  it("length-checks after cleaning, and a name of only control characters is refused", async () => {
    // 60 real characters hidden among control characters is fine.
    returningRows("update", [{ id: "se1" }]);
    const padded = `${RLO}${"a".repeat(30)}\u0000   \t${"b".repeat(29)}`;
    expect(
      await startNamedSession(withSession(), { name: padded }, NOW)
    ).toMatchObject({
      ok: true,
      name: `${"a".repeat(30)} ${"b".repeat(29)}`,
    });
    expect(
      await startNamedSession(withSession(), { name: `${RLO}\u0000${RLM}` }, NOW)
    ).toEqual({ error: SESSION_NAME_ERROR });
    // A label of only control characters clears it.
    expect(
      await startNamedSession(
        withSession({ label: "x" }),
        { label: `${RLO}\u0007` },
        NOW
      )
    ).toMatchObject({ ok: true, label: null });
  });

  it("keeps the current name when only a label is given, and an empty label clears it", async () => {
    returningRows("update", [{ id: "se1" }]);
    const a = withSession({ label: "Old" });
    const kept = await startNamedSession(a, { label: "New" }, NOW);
    expect(kept).toMatchObject({
      ok: true,
      name: "Claude Code laptop · 3fa2",
      label: "New",
    });
    const cleared = await startNamedSession(a, { label: "   " }, NOW);
    expect(cleared).toMatchObject({ ok: true, label: null });
    const sets = writesTo("update", agent).map(setOf);
    expect(sets[0]).toEqual({
      name: "Claude Code laptop · 3fa2",
      label: "New",
      updatedAt: NOW,
    });
    expect(sets[1]).toEqual({
      name: "Claude Code laptop · 3fa2",
      label: null,
      updatedAt: NOW,
    });
  });

  it("after a write it ends the old session and starts a new one on the same connection", async () => {
    returningRows("insert", [{ id: "new" }]);
    dbState.selectQueue.push(
      [sessionRow({ firstWriteAt: new Date("2026-12-05T11:00:00Z") })],
      [{ workspaceId: "w1" }]
    );
    const res = await startNamedSession(
      withSession({ hasWritten: true }),
      { name: "Second task", label: "Now on docs" },
      NOW
    );
    expect(res).toMatchObject({
      ok: true,
      name: "Second task",
      label: "Now on docs",
      renamed: false,
    });
    if (!("sessionId" in res)) {
      throw new Error("expected a session");
    }
    expect(res.sessionId).not.toBe("se1");
    expect(dbState.inTx).toBe(false);

    const ended = writesTo("update", agent);
    expect(ended).toHaveLength(1);
    expect(setOf(ended[0])).toEqual({ endedAt: NOW, updatedAt: NOW });

    const inserts = writesTo("insert", agent);
    expect(inserts).toHaveLength(1);
    expect(valuesOf(inserts[0])).toMatchObject({
      id: res.sessionId,
      kind: "session",
      tokenId: "tok1",
      connectionId: UUID,
      ownerUserId: "u1",
      name: "Second task",
      label: "Now on docs",
      lastSeenAt: NOW,
    });
  });

  it("the restart path refreshes the agents page of every workspace whose claims it cleared", async () => {
    returningRows("insert", [{ id: "new" }]);
    dbState.selectQueue.push(
      [sessionRow({ firstWriteAt: new Date("2026-12-05T11:00:00Z") })],
      [{ workspaceId: "w1" }, { workspaceId: "w2" }, { workspaceId: "w1" }]
    );
    await startNamedSession(
      withSession({ hasWritten: true }),
      { name: "Second task" },
      NOW
    );
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(2);
    expect(h.refreshWorkspace).toHaveBeenCalledWith("w1", ["/w1/agents"]);
    expect(h.refreshWorkspace).toHaveBeenCalledWith("w2", ["/w2/agents"]);
  });

  it("the restart path refreshes nothing when the old session had no assignments", async () => {
    returningRows("insert", [{ id: "new" }]);
    dbState.selectQueue.push(
      [sessionRow({ firstWriteAt: new Date("2026-12-05T11:00:00Z") })],
      []
    );
    await startNamedSession(
      withSession({ hasWritten: true }),
      { name: "Second task" },
      NOW
    );
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("two parallel start_session calls: the loser of the insert returns the winner's session", async () => {
    // The unique index on the active (token, connection) row lets one insert
    // win; the other gets nothing back and reads the winner instead of failing.
    dbState.selectQueue.push(
      [sessionRow({ firstWriteAt: new Date("2026-12-05T11:00:00Z") })],
      [],
      [
        {
          id: "winner",
          name: "Docs pass",
          label: "Writing docs",
          parentAgentId: null,
          lastSeenAt: NOW,
          firstWriteAt: null,
        },
      ]
    );
    const res = await startNamedSession(
      withSession({ hasWritten: true }),
      { name: "Second task" },
      NOW
    );
    expect(res).toEqual({
      ok: true,
      sessionId: "winner",
      name: "Docs pass",
      label: "Writing docs",
      renamed: false,
    });
    const [insert] = writesTo("insert", agent);
    expect(insert.args).toContain("onConflictDoNothing");
  });

  it("gives the new session a default name when none is given", async () => {
    returningRows("insert", [{ id: "new" }]);
    dbState.selectQueue.push(
      [sessionRow({ firstWriteAt: new Date("2026-12-05T11:00:00Z") })],
      []
    );
    const res = await startNamedSession(
      withSession({ hasWritten: true }),
      { label: "Fresh start" },
      NOW
    );
    expect(res).toMatchObject({
      ok: true,
      name: "Claude Code laptop · 3fa2",
      label: "Fresh start",
      renamed: false,
    });
  });
});

describe("endConnectionSession", () => {
  it("does nothing without a session", async () => {
    expect(await endConnectionSession(actor(), NOW)).toEqual({
      ok: true,
      ended: false,
    });
    expect(dbState.writes).toHaveLength(0);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });

  it("clears working state and refreshes the agents page", async () => {
    dbState.selectQueue.push([
      { workspaceId: "w1" },
      { workspaceId: "w2" },
      { workspaceId: "w1" },
    ]);
    expect(await endConnectionSession(withSession(), NOW)).toEqual({
      ok: true,
      ended: true,
    });
    const ended = writesTo("update", agent);
    expect(ended).toHaveLength(1);
    expect(setOf(ended[0])).toEqual({ endedAt: NOW, updatedAt: NOW });
    const cleared = writesTo("update", taskAgentAssignee);
    expect(cleared).toHaveLength(1);
    expect(setOf(cleared[0])).toMatchObject({
      workingSince: null,
      note: null,
      updatedAt: NOW,
    });
    expect(tableOf(cleared[0])).toBe("task_agent_assignee");
    expect(h.refreshWorkspace).toHaveBeenCalledTimes(2);
    expect(h.refreshWorkspace).toHaveBeenCalledWith("w1", ["/w1/agents"]);
    expect(h.refreshWorkspace).toHaveBeenCalledWith("w2", ["/w2/agents"]);
  });

  it("refreshes nothing when the session had no assignments", async () => {
    dbState.selectQueue.push([]);
    await endConnectionSession(withSession(), NOW);
    expect(h.refreshWorkspace).not.toHaveBeenCalled();
  });
});

describe("markSessionWrite", () => {
  it("is a no-op without a session", async () => {
    await markSessionWrite(actor(), NOW);
    expect(dbState.writes).toHaveLength(0);
  });

  it("runs once and never for sessions that already wrote", async () => {
    await markSessionWrite(withSession({ hasWritten: true }), NOW);
    expect(dbState.writes).toHaveLength(0);

    await markSessionWrite(withSession({ hasWritten: false }), NOW);
    const updates = writesTo("update", agent);
    expect(updates).toHaveLength(1);
    expect(setOf(updates[0])).toEqual({ firstWriteAt: NOW, updatedAt: NOW });
  });

  it("is awaited: the write has finished when it returns", async () => {
    let finished = false;
    const { db } = await import("@/lib/db");
    vi.mocked(db.update).mockImplementationOnce((() => {
      const chain: Record<string, unknown> = {
        set: () => chain,
        where: () => chain,
        // biome-ignore lint/suspicious/noThenProperty: mirrors Drizzle's thenable builder
        then: (resolve: (v: unknown) => unknown) =>
          new Promise((r) =>
            setTimeout(() => {
              finished = true;
              r(undefined);
            }, 5)
          ).then(resolve),
      };
      return chain;
    }) as never);
    await markSessionWrite(withSession(), NOW);
    expect(finished).toBe(true);
  });
});
