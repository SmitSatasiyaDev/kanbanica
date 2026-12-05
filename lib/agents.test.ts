import { createHash } from "node:crypto";
import type { Table } from "drizzle-orm";
import { getTableName } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  eligible: vi.fn(),
  and: vi.fn(),
  eq: vi.fn(),
  ne: vi.fn(),
}));

vi.mock("@/lib/db", async () => (await import("@/test/authz-mock")).dbMock());
vi.mock("@/lib/api-token", async (orig) => ({
  ...(await orig<typeof import("@/lib/api-token")>()),
  tokenEligibleWorkspaces: h.eligible,
}));
// Record the conditions the lib builds; the real builders still run. The db
// mock never evaluates WHERE, so scoping is asserted on the recorded calls.
vi.mock("drizzle-orm", async (orig) => {
  const actual = await orig<typeof import("drizzle-orm")>();
  h.and.mockImplementation(actual.and);
  h.eq.mockImplementation(actual.eq);
  h.ne.mockImplementation(actual.ne);
  return { ...actual, and: h.and, eq: h.eq, ne: h.ne };
});

import { agent, agentSpaceGrant, apiToken, workspace } from "@/db/schema";
import * as constants from "@/lib/agent-constants";
import * as agentsModule from "@/lib/agents";
import {
  AgentError,
  createAgent,
  deleteAgent,
  getAgentImage,
  issueAgentToken,
  listAgents,
  revokeAgentToken,
  setAgentImage,
  updateAgent,
} from "@/lib/agents";
import { db } from "@/lib/db";
import { dbState } from "@/test/authz-mock";

describe("agent constants re-export", () => {
  it("lib/agents re-exports the values from lib/agent-constants", () => {
    expect(agentsModule.MAX_AGENTS_PER_WORKSPACE).toBe(
      constants.MAX_AGENTS_PER_WORKSPACE
    );
    expect(agentsModule.AGENT_NAME_MAX_LENGTH).toBe(
      constants.AGENT_NAME_MAX_LENGTH
    );
    expect(agentsModule.AGENT_GRANT_LEVELS).toBe(constants.AGENT_GRANT_LEVELS);
  });
});

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const tableOf = (w: { table: unknown }) => getTableName(w.table as Table);
const writesTo = (op: string, table: Table) =>
  dbState.writes.filter((w) => w.op === op && w.table === table);
const valuesOf = (w: { args: unknown[] }) =>
  w.args[w.args.indexOf("values") + 1] as Record<string, unknown>;
const setOf = (w: { args: unknown[] }) =>
  w.args[w.args.indexOf("set") + 1] as Record<string, unknown>;

// Everything written through `.values()` and `.set()`, as one string.
const writtenPayloads = () =>
  JSON.stringify(
    dbState.writes.map((w) =>
      w.args.filter(
        (_, i) => w.args[i - 1] === "values" || w.args[i - 1] === "set"
      )
    )
  );

// True when some `and(...)` was built from `eq(agent.id, id)` and
// `eq(agent.workspaceId, workspaceId)`, i.e. the load is scoped to both.
function loadScopedTo(agentId: string, workspaceId: string) {
  const eqFor = (cond: unknown) => {
    const i = h.eq.mock.results.findIndex((r) => r.value === cond);
    return i === -1 ? null : h.eq.mock.calls[i];
  };
  return h.and.mock.calls.some((args: unknown[]) => {
    const calls = args.map(eqFor).filter(Boolean) as unknown[][];
    return (
      calls.some((c) => c[0] === agent.id && c[1] === agentId) &&
      calls.some((c) => c[0] === agent.workspaceId && c[1] === workspaceId)
    );
  });
}

const agentRow = (o: Record<string, unknown> = {}) => ({
  id: "ag1",
  workspaceId: "ws-1",
  ownerUserId: "owner1",
  name: "Release Bot",
  image: null,
  scope: "write",
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
  ...o,
});

const createInput = {
  workspaceId: "ws-1",
  ownerUserId: "owner1",
  name: "Release Bot",
  scope: "write" as const,
  grants: [],
  expiresInDays: 90 as const,
};

// Row locks (`select ... for("update")`) taken by the lib. The shared db mock's
// select chain has no `.for`, so add one that records the strength and how
// many writes had happened by then.
const locks: { strength: string; writesBefore: number }[] = [];

// Call after every `dbState.reset()`, which restores the plain select chain.
function installSelectLocks() {
  locks.length = 0;
  const baseSelect = vi
    .mocked(db.select)
    .getMockImplementation() as unknown as (
    ...args: unknown[]
  ) => Record<string, unknown>;
  vi.mocked(db.select).mockImplementation(((...args: unknown[]) => {
    const chain = baseSelect(...args);
    chain.for = (strength: string) => {
      locks.push({ strength, writesBefore: dbState.writes.length });
      return chain;
    };
    return chain;
  }) as never);
}

beforeEach(() => {
  dbState.reset();
  installSelectLocks();
  h.and.mockClear();
  h.eq.mockClear();
  h.ne.mockClear();
  h.eligible.mockReset();
  h.eligible.mockResolvedValue([{ id: "ws-1", name: "Acme" }]);
});

// Selects createAgent makes, in order: name check, project lookup (only when
// there are grants), the workspace row lock, then the agent count.
function queueCreate(
  o: { count?: number; taken?: boolean; grantIds?: string[] } = {}
) {
  dbState.selectQueue.push(o.taken ? [{ id: "ag0" }] : []);
  if (o.grantIds) {
    dbState.selectQueue.push(o.grantIds.map((id) => ({ id })));
  }
  dbState.selectQueue.push([{ id: "ws-1" }], [{ n: o.count ?? 0 }]);
}

describe("createAgent", () => {
  it("stores only the token hash and returns the plain token once", async () => {
    queueCreate();
    const result = await createAgent(createInput);

    expect(result.token.startsWith("kbn_")).toBe(true);
    expect(result.tokenPrefix).toBe(result.token.slice(4, 12));
    const [tokenWrite] = writesTo("insert", apiToken);
    const row = valuesOf(tokenWrite);
    expect(row.tokenHash).toBe(sha256(result.token));
    expect(row).toMatchObject({
      agentId: result.agentId,
      userId: "owner1",
      workspaceId: "ws-1",
      scope: "write",
      name: "Release Bot",
      tokenPrefix: result.tokenPrefix,
    });
    expect(row).not.toHaveProperty("token");
    // The scan sees the written hash, so a clean result is not an empty scan.
    expect(writtenPayloads()).toContain(sha256(result.token));
    expect(writtenPayloads()).not.toContain(result.token);
  });

  it("writes the agent, its grants and its token in one transaction", async () => {
    queueCreate({ grantIds: ["s1", "s2"] });
    const { agentId } = await createAgent({
      ...createInput,
      name: "  Release Bot  ",
      grants: [
        { spaceId: "s1", level: "edit" },
        { spaceId: "s2", level: "view" },
      ],
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(dbState.writes.map(tableOf)).toEqual([
      "agent",
      "agent_space_grant",
      "api_token",
    ]);
    expect(valuesOf(dbState.writes[0])).toMatchObject({
      id: agentId,
      workspaceId: "ws-1",
      ownerUserId: "owner1",
      name: "Release Bot",
      scope: "write",
    });
    expect(valuesOf(dbState.writes[1])).toEqual([
      expect.objectContaining({ agentId, spaceId: "s1", level: "edit" }),
      expect.objectContaining({ agentId, spaceId: "s2", level: "view" }),
    ]);
  });

  it("sets the token expiry from the preset, or none for never", async () => {
    queueCreate();
    await createAgent(createInput);
    const expiresAt = valuesOf(writesTo("insert", apiToken)[0])
      .expiresAt as Date;
    const days = (expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.99);
    expect(days).toBeLessThan(90.01);

    dbState.reset();
    installSelectLocks();
    queueCreate();
    await createAgent({ ...createInput, expiresInDays: null });
    expect(valuesOf(writesTo("insert", apiToken)[0]).expiresAt).toBeNull();
  });

  it("refuses the 26th agent", async () => {
    queueCreate({ count: 25 });
    await expect(createAgent(createInput)).rejects.toMatchObject({
      code: "LIMIT_REACHED",
    });
    expect(dbState.writes).toEqual([]);
  });

  it("allows the 25th agent", async () => {
    queueCreate({ count: 24 });
    await expect(createAgent(createInput)).resolves.toBeDefined();
  });

  it("locks the workspace row and counts inside the transaction, before any write", async () => {
    queueCreate();
    await createAgent(createInput);
    // One lock, taken before the first insert, so two creates serialize and
    // the second sees the first's agent in its count.
    expect(locks).toEqual([{ strength: "update", writesBefore: 0 }]);
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(
      h.eq.mock.calls.some(
        (c: unknown[]) => c[0] === workspace.id && c[1] === "ws-1"
      )
    ).toBe(true);
  });

  it("refuses a name that differs only in case", async () => {
    queueCreate({ taken: true });
    await expect(
      createAgent({ ...createInput, name: "RELEASE BOT" })
    ).rejects.toMatchObject({ code: "NAME_TAKEN" });
    // The check compares lower-cased names.
    expect(h.eq.mock.calls.some((c: unknown[]) => c[1] === "release bot")).toBe(
      true
    );
    expect(dbState.writes).toEqual([]);
  });

  it.each([
    [
      "raw",
      Object.assign(new Error("duplicate"), {
        code: "23505",
        constraint: "agent_workspace_name_unique",
      }),
    ],
    [
      "wrapped by drizzle",
      Object.assign(new Error("Failed query"), {
        cause: Object.assign(new Error("duplicate"), {
          code: "23505",
          constraint: "agent_workspace_name_unique",
        }),
      }),
    ],
  ])(
    "maps a unique violation on the name index (%s) to NAME_TAKEN",
    async (_label, dbError) => {
      queueCreate();
      vi.mocked(db.insert).mockImplementationOnce(
        () => ({ values: () => Promise.reject(dbError) }) as never
      );
      await expect(createAgent(createInput)).rejects.toMatchObject({
        code: "NAME_TAKEN",
      });
    }
  );

  it("does not turn other database errors into NAME_TAKEN", async () => {
    queueCreate();
    const boom = new Error("connection reset");
    vi.mocked(db.insert).mockImplementationOnce(
      () => ({ values: () => Promise.reject(boom) }) as never
    );
    await expect(createAgent(createInput)).rejects.toBe(boom);
  });

  it("refuses a grant for a project in another workspace", async () => {
    // The space lookup finds only s1, so s9 belongs elsewhere.
    queueCreate({ grantIds: ["s1"] });
    await expect(
      createAgent({
        ...createInput,
        grants: [
          { spaceId: "s1", level: "view" },
          { spaceId: "s9", level: "view" },
        ],
      })
    ).rejects.toMatchObject({ code: "INVALID_GRANT" });
    expect(dbState.writes).toEqual([]);
  });

  it("refuses duplicate project grants", async () => {
    queueCreate({ grantIds: ["s1"] });
    await expect(
      createAgent({
        ...createInput,
        grants: [
          { spaceId: "s1", level: "view" },
          { spaceId: "s1", level: "edit" },
        ],
      })
    ).rejects.toMatchObject({ code: "INVALID_GRANT" });
    expect(dbState.writes).toEqual([]);
  });

  it("refuses an owner who is a guest in the workspace", async () => {
    // tokenEligibleWorkspaces leaves out workspaces where the user is a guest.
    h.eligible.mockResolvedValue([{ id: "ws-other", name: "Other" }]);
    await expect(createAgent(createInput)).rejects.toMatchObject({
      code: "OWNER_NOT_ELIGIBLE",
    });
    expect(h.eligible).toHaveBeenCalledWith("owner1");
    expect(dbState.writes).toEqual([]);
  });

  it("allows an empty grant set", async () => {
    queueCreate();
    await expect(createAgent(createInput)).resolves.toBeDefined();
    expect(writesTo("insert", agentSpaceGrant)).toEqual([]);
    // Only the agent row and its token are written.
    expect(dbState.writes.map(tableOf)).toEqual(["agent", "api_token"]);
  });
});

describe("issueAgentToken", () => {
  it("revokes the active token and makes the issuer the owner", async () => {
    // Load, then the agent row lock and the grant count inside the transaction.
    dbState.selectQueue.push([agentRow()], [agentRow()], [{ n: 2 }]);
    const result = await issueAgentToken({
      workspaceId: "ws-1",
      agentId: "ag1",
      ownerUserId: "owner2",
      expiresInDays: 30,
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(dbState.writes.map((w) => [w.op, tableOf(w)])).toEqual([
      ["update", "api_token"],
      ["insert", "api_token"],
      ["update", "agent"],
    ]);
    expect(setOf(dbState.writes[0])).toHaveProperty("revokedAt");
    expect(setOf(dbState.writes[0])).toHaveProperty("updatedAt");
    const row = valuesOf(dbState.writes[1]);
    expect(row).toMatchObject({
      agentId: "ag1",
      userId: "owner2",
      workspaceId: "ws-1",
      name: "Release Bot",
      scope: "write",
      tokenHash: sha256(result.token),
    });
    expect(result.tokenPrefix).toBe(result.token.slice(4, 12));
    expect(setOf(dbState.writes[2])).toMatchObject({ ownerUserId: "owner2" });
    expect(writtenPayloads()).not.toContain(result.token);
    // The agent's details for the audit entry.
    expect(result).toMatchObject({
      name: "Release Bot",
      scope: "write",
      grantCount: 2,
    });
  });

  it("locks the agent row before it revokes or inserts anything", async () => {
    dbState.selectQueue.push([agentRow()], [agentRow()], [{ n: 0 }]);
    await issueAgentToken({
      workspaceId: "ws-1",
      agentId: "ag1",
      ownerUserId: "owner2",
      expiresInDays: null,
    });
    // Two concurrent re-issues serialize on this lock, so the second one
    // revokes the first one's token instead of leaving two live tokens.
    expect(locks).toEqual([{ strength: "update", writesBefore: 0 }]);
    expect(
      h.eq.mock.calls.some(
        (c: unknown[]) => c[0] === agent.id && c[1] === "ag1"
      )
    ).toBe(true);
  });

  it("builds the audit info from the locked row, not the earlier read", async () => {
    // The agent was renamed and made read-only while this call waited for the lock.
    dbState.selectQueue.push(
      [agentRow()],
      [agentRow({ name: "Renamed Bot", scope: "read" })],
      [{ n: 5 }]
    );
    const result = await issueAgentToken({
      workspaceId: "ws-1",
      agentId: "ag1",
      ownerUserId: "owner2",
      expiresInDays: null,
    });
    expect(result).toMatchObject({
      name: "Renamed Bot",
      scope: "read",
      grantCount: 5,
    });
    // The new token row carries the locked row's name too.
    expect(valuesOf(dbState.writes[1])).toMatchObject({ name: "Renamed Bot" });
  });

  it("answers NOT_FOUND when the agent is deleted while waiting for the lock", async () => {
    dbState.selectQueue.push([agentRow()], []);
    await expect(
      issueAgentToken({
        workspaceId: "ws-1",
        agentId: "ag1",
        ownerUserId: "owner2",
        expiresInDays: null,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(dbState.writes).toEqual([]);
  });

  it("refuses an owner who is not an eligible member", async () => {
    dbState.selectQueue.push([agentRow()]);
    h.eligible.mockResolvedValue([]);
    await expect(
      issueAgentToken({
        workspaceId: "ws-1",
        agentId: "ag1",
        ownerUserId: "guest1",
        expiresInDays: null,
      })
    ).rejects.toMatchObject({ code: "OWNER_NOT_ELIGIBLE" });
    expect(dbState.writes).toEqual([]);
  });
});

describe("revokeAgentToken", () => {
  it("revokes the agent's active tokens", async () => {
    // The agent row lock, then the grant count, both inside the transaction.
    dbState.selectQueue.push([agentRow()], [{ n: 3 }]);
    const info = await revokeAgentToken("ws-1", "ag1");
    expect(dbState.writes.map((w) => [w.op, tableOf(w)])).toEqual([
      ["update", "api_token"],
    ]);
    expect(setOf(dbState.writes[0])).toHaveProperty("revokedAt");
    expect(info).toEqual({
      name: "Release Bot",
      scope: "write",
      grantCount: 3,
    });
  });

  it("takes the agent row lock in a transaction before it revokes", async () => {
    dbState.selectQueue.push([agentRow()], [{ n: 0 }]);
    await revokeAgentToken("ws-1", "ag1");
    // A concurrent re-issue holds the same lock, so a revoke cannot slip in
    // between its revoke-old and insert-new and leave the new token live.
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(locks).toEqual([{ strength: "update", writesBefore: 0 }]);
    expect(loadScopedTo("ag1", "ws-1")).toBe(true);
  });

  it("answers NOT_FOUND, and writes nothing, when the agent is gone", async () => {
    dbState.selectQueue.push([]);
    await expect(revokeAgentToken("ws-1", "ag1")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(dbState.writes).toEqual([]);
  });
});

describe("updateAgent", () => {
  it("replaces grants and leaves tokens alone", async () => {
    dbState.selectQueue.push([agentRow()], [{ id: "s3" }]);
    const info = await updateAgent({
      workspaceId: "ws-1",
      agentId: "ag1",
      scope: "read",
      grants: [{ spaceId: "s3", level: "full_access" }],
    });
    // The state after the update, plus the name it had before.
    expect(info).toEqual({
      previousName: "Release Bot",
      name: "Release Bot",
      scope: "read",
      grantCount: 1,
    });

    expect(dbState.writes.map((w) => [w.op, tableOf(w)])).toEqual([
      ["update", "agent"],
      ["delete", "agent_space_grant"],
      ["insert", "agent_space_grant"],
    ]);
    expect(setOf(dbState.writes[0])).toMatchObject({ scope: "read" });
    expect(setOf(dbState.writes[0])).toHaveProperty("updatedAt");
    expect(valuesOf(dbState.writes[2])).toEqual([
      expect.objectContaining({
        agentId: "ag1",
        spaceId: "s3",
        level: "full_access",
      }),
    ]);
    expect(dbState.writes.some((w) => tableOf(w) === "api_token")).toBe(false);
  });

  it("clears every grant when given an empty set", async () => {
    dbState.selectQueue.push([agentRow()]);
    await updateAgent({ workspaceId: "ws-1", agentId: "ag1", grants: [] });
    expect(dbState.writes.map((w) => [w.op, tableOf(w)])).toEqual([
      ["update", "agent"],
      ["delete", "agent_space_grant"],
    ]);
  });

  it("leaves grants alone when none are given", async () => {
    dbState.selectQueue.push([agentRow()]);
    await updateAgent({ workspaceId: "ws-1", agentId: "ag1", scope: "read" });
    expect(dbState.writes.map((w) => [w.op, tableOf(w)])).toEqual([
      ["update", "agent"],
    ]);
  });

  it("reports the old and new name on a rename, with the unchanged grant count", async () => {
    // Load, name check (free), then the grant count because no grants were sent.
    dbState.selectQueue.push([agentRow()], [], [{ n: 4 }]);
    expect(
      await updateAgent({
        workspaceId: "ws-1",
        agentId: "ag1",
        name: "  Triage Bot ",
      })
    ).toEqual({
      previousName: "Release Bot",
      name: "Triage Bot",
      scope: "write",
      grantCount: 4,
    });
    expect(setOf(dbState.writes[0])).toMatchObject({ name: "Triage Bot" });
  });

  it("renames the agent's token rows in the same transaction", async () => {
    dbState.selectQueue.push([agentRow()], [], [{ n: 0 }]);
    await updateAgent({
      workspaceId: "ws-1",
      agentId: "ag1",
      name: "Triage Bot",
    });

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(dbState.writes.map((w) => [w.op, tableOf(w)])).toEqual([
      ["update", "agent"],
      ["update", "api_token"],
    ]);
    const tokenSet = setOf(dbState.writes[1]);
    expect(tokenSet).toMatchObject({ name: "Triage Bot" });
    expect(tokenSet).toHaveProperty("updatedAt");
    // Scoped to this agent's tokens, revoked ones included.
    expect(
      h.eq.mock.calls.some(
        (c: unknown[]) => c[0] === apiToken.agentId && c[1] === "ag1"
      )
    ).toBe(true);
  });

  it("refuses a rename onto another agent's name, ignoring itself", async () => {
    dbState.selectQueue.push([agentRow()], [{ id: "ag2" }]);
    await expect(
      updateAgent({ workspaceId: "ws-1", agentId: "ag1", name: "Triage Bot" })
    ).rejects.toMatchObject({ code: "NAME_TAKEN" });
    expect(
      h.ne.mock.calls.some(
        (c: unknown[]) => c[0] === agent.id && c[1] === "ag1"
      )
    ).toBe(true);
    expect(dbState.writes).toEqual([]);
  });

  it("refuses a grant for a project in another workspace", async () => {
    dbState.selectQueue.push([agentRow()], []);
    await expect(
      updateAgent({
        workspaceId: "ws-1",
        agentId: "ag1",
        grants: [{ spaceId: "s9", level: "view" }],
      })
    ).rejects.toMatchObject({ code: "INVALID_GRANT" });
    expect(dbState.writes).toEqual([]);
  });
});

describe("image, delete and list", () => {
  it("getAgentImage returns the stored key", async () => {
    dbState.selectQueue.push([
      agentRow({ image: "avatars/agents/ag1/x.webp" }),
    ]);
    expect(await getAgentImage("ws-1", "ag1")).toBe(
      "avatars/agents/ag1/x.webp"
    );
  });

  it("setAgentImage writes the key and clears it with null", async () => {
    dbState.selectQueue.push([agentRow()]);
    await setAgentImage("ws-1", "ag1", "avatars/agents/ag1/y.webp");
    expect(setOf(dbState.writes[0])).toMatchObject({
      image: "avatars/agents/ag1/y.webp",
    });

    dbState.reset();
    installSelectLocks();
    dbState.selectQueue.push([agentRow()]);
    await setAgentImage("ws-1", "ag1", null);
    expect(setOf(dbState.writes[0])).toMatchObject({ image: null });
  });

  it("setAgentImage locks the agent row and returns the previous key", async () => {
    dbState.selectQueue.push([
      agentRow({ image: "avatars/agents/ag1/old.webp" }),
    ]);
    const previous = await setAgentImage(
      "ws-1",
      "ag1",
      "avatars/agents/ag1/new.webp"
    );

    // Two concurrent uploads serialize here, so each one gets the key the
    // other one just wrote and deletes it: no stored file is left behind.
    expect(previous).toBe("avatars/agents/ag1/old.webp");
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(locks).toEqual([{ strength: "update", writesBefore: 0 }]);
    expect(loadScopedTo("ag1", "ws-1")).toBe(true);
  });

  it("setAgentImage returns null when there was no image", async () => {
    dbState.selectQueue.push([agentRow({ image: null })]);
    expect(await setAgentImage("ws-1", "ag1", "k.webp")).toBeNull();
  });

  it("deleteAgent deletes only the agent row (cascade does the rest)", async () => {
    dbState.selectQueue.push([agentRow()], [{ n: 2 }]);
    const info = await deleteAgent("ws-1", "ag1");
    expect(dbState.writes.map((w) => [w.op, tableOf(w)])).toEqual([
      ["delete", "agent"],
    ]);
    // Returned so the audit entry keeps the name of a hard-deleted agent.
    expect(info).toEqual({
      name: "Release Bot",
      scope: "write",
      grantCount: 2,
    });
  });

  it("listAgents returns each agent with its grants and active token", async () => {
    const created = new Date("2026-02-01");
    dbState.selectQueue.push(
      [
        { ...agentRow(), ownerName: "Dana" },
        {
          ...agentRow({ id: "ag2", name: "Triage Bot", scope: "read" }),
          ownerName: null,
        },
      ],
      [{ agentId: "ag1", spaceId: "s1", level: "edit" }],
      [
        {
          id: "t1",
          agentId: "ag1",
          tokenPrefix: "abcd1234",
          expiresAt: null,
          lastUsedAt: null,
          createdAt: created,
        },
      ]
    );

    const list = await listAgents("ws-1");

    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      id: "ag1",
      name: "Release Bot",
      scope: "write",
      ownerUserId: "owner1",
      ownerName: "Dana",
      grants: [{ spaceId: "s1", level: "edit" }],
      token: {
        id: "t1",
        tokenPrefix: "abcd1234",
        expiresAt: null,
        lastUsedAt: null,
        createdAt: created,
      },
    });
    expect(list[1]).toMatchObject({
      id: "ag2",
      scope: "read",
      ownerName: null,
      grants: [],
      token: null,
    });
    expect(JSON.stringify(list)).not.toContain("tokenHash");
  });

  it("listAgents makes no grant or token query for an empty workspace", async () => {
    dbState.selectQueue.push([]);
    expect(await listAgents("ws-1")).toEqual([]);
    expect(db.select).toHaveBeenCalledTimes(1);
  });
});

describe("named agents are filtered by kind", () => {
  // Sessions share the agent table. Every query that means "named agent" must
  // say kind = 'agent', or sessions would count toward the cap, collide with
  // names and show up in Settings. The db mock never evaluates WHERE, so this
  // asserts on the conditions the lib builds.
  const kindEqCalls = () =>
    h.eq.mock.calls.filter(
      (c: unknown[]) => c[0] === agent.kind && c[1] === "agent"
    ).length;

  it("loadAgent filters kind = agent", async () => {
    dbState.selectQueue.push([agentRow()]);
    await getAgentImage("ws-1", "ag1");
    expect(kindEqCalls()).toBe(1);
  });

  it("listAgents filters kind = agent", async () => {
    dbState.selectQueue.push([]);
    await listAgents("ws-1");
    expect(kindEqCalls()).toBe(1);
  });

  it("createAgent filters the name check and the cap count by kind", async () => {
    queueCreate();
    await createAgent(createInput);
    // assertNameFree + the count inside the transaction.
    expect(kindEqCalls()).toBe(2);
  });

  it("updateAgent filters load, name check and update by kind", async () => {
    dbState.selectQueue.push([agentRow()], [], [{ n: 0 }]);
    await updateAgent({ workspaceId: "ws-1", agentId: "ag1", name: "Triage" });
    // loadAgent + assertNameFree + the update's WHERE.
    expect(kindEqCalls()).toBe(3);
  });

  it("deleteAgent filters the load and the delete by kind", async () => {
    dbState.selectQueue.push([agentRow()], [{ n: 0 }]);
    await deleteAgent("ws-1", "ag1");
    expect(kindEqCalls()).toBe(2);
  });

  it("setAgentImage filters the load and the update by kind", async () => {
    dbState.selectQueue.push([agentRow()]);
    await setAgentImage("ws-1", "ag1", null);
    expect(kindEqCalls()).toBe(2);
  });

  it("issueAgentToken filters the load, the row lock and the owner update by kind", async () => {
    // The load, the row lock, then the grant count of the audit info.
    dbState.selectQueue.push([agentRow()], [agentRow()], [{ n: 0 }]);
    await issueAgentToken({
      workspaceId: "ws-1",
      agentId: "ag1",
      ownerUserId: "owner2",
      expiresInDays: null,
    });
    expect(kindEqCalls()).toBe(3);
  });

  it("createAgent inserts kind agent", async () => {
    queueCreate();
    await createAgent(createInput);
    expect(valuesOf(writesTo("insert", agent)[0])).toMatchObject({
      kind: "agent",
    });
  });
});

describe("NOT_FOUND for an agent of another workspace", () => {
  const calls: [string, () => Promise<unknown>][] = [
    [
      "updateAgent",
      () => updateAgent({ workspaceId: "ws-2", agentId: "ag1", name: "X" }),
    ],
    [
      "issueAgentToken",
      () =>
        issueAgentToken({
          workspaceId: "ws-2",
          agentId: "ag1",
          ownerUserId: "owner1",
          expiresInDays: null,
        }),
    ],
    ["revokeAgentToken", () => revokeAgentToken("ws-2", "ag1")],
    ["getAgentImage", () => getAgentImage("ws-2", "ag1")],
    ["setAgentImage", () => setAgentImage("ws-2", "ag1", null)],
    ["deleteAgent", () => deleteAgent("ws-2", "ag1")],
  ];

  it.each(calls)("%s", async (_name, run) => {
    h.eligible.mockResolvedValue([{ id: "ws-2", name: "Other" }]);
    // The load is scoped to id AND workspace, so it finds nothing.
    dbState.selectQueue.push([]);
    const err: unknown = await run().catch((e) => e);
    expect(err).toBeInstanceOf(AgentError);
    expect((err as AgentError).code).toBe("NOT_FOUND");
    expect(dbState.writes).toEqual([]);
    expect(loadScopedTo("ag1", "ws-2")).toBe(true);
  });
});
