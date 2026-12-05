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

import { agent, agentSpaceGrant, apiToken } from "@/db/schema";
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

beforeEach(() => {
  dbState.reset();
  h.and.mockClear();
  h.eq.mockClear();
  h.ne.mockClear();
  h.eligible.mockReset();
  h.eligible.mockResolvedValue([{ id: "ws-1", name: "Acme" }]);
});

describe("createAgent", () => {
  it("stores only the token hash and returns the plain token once", async () => {
    dbState.selectQueue.push([{ n: 0 }], []);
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
    dbState.selectQueue.push([{ n: 0 }], [], [{ id: "s1" }, { id: "s2" }]);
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
    dbState.selectQueue.push([{ n: 0 }], []);
    await createAgent(createInput);
    const expiresAt = valuesOf(writesTo("insert", apiToken)[0])
      .expiresAt as Date;
    const days = (expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.99);
    expect(days).toBeLessThan(90.01);

    dbState.reset();
    dbState.selectQueue.push([{ n: 0 }], []);
    await createAgent({ ...createInput, expiresInDays: null });
    expect(valuesOf(writesTo("insert", apiToken)[0]).expiresAt).toBeNull();
  });

  it("refuses the 26th agent", async () => {
    dbState.selectQueue.push([{ n: 25 }]);
    await expect(createAgent(createInput)).rejects.toMatchObject({
      code: "LIMIT_REACHED",
    });
    expect(dbState.writes).toEqual([]);
  });

  it("allows the 25th agent", async () => {
    dbState.selectQueue.push([{ n: 24 }], []);
    await expect(createAgent(createInput)).resolves.toBeDefined();
  });

  it("refuses a name that differs only in case", async () => {
    dbState.selectQueue.push([{ n: 1 }], [{ id: "ag0" }]);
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
      dbState.selectQueue.push([{ n: 0 }], []);
      vi.mocked(db.insert).mockImplementationOnce(
        () => ({ values: () => Promise.reject(dbError) }) as never
      );
      await expect(createAgent(createInput)).rejects.toMatchObject({
        code: "NAME_TAKEN",
      });
    }
  );

  it("does not turn other database errors into NAME_TAKEN", async () => {
    dbState.selectQueue.push([{ n: 0 }], []);
    const boom = new Error("connection reset");
    vi.mocked(db.insert).mockImplementationOnce(
      () => ({ values: () => Promise.reject(boom) }) as never
    );
    await expect(createAgent(createInput)).rejects.toBe(boom);
  });

  it("refuses a grant for a project in another workspace", async () => {
    // The space lookup finds only s1, so s9 belongs elsewhere.
    dbState.selectQueue.push([{ n: 0 }], [], [{ id: "s1" }]);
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
    dbState.selectQueue.push([{ n: 0 }], [], [{ id: "s1" }]);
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
    dbState.selectQueue.push([{ n: 0 }], []);
    await expect(createAgent(createInput)).resolves.toBeDefined();
    expect(writesTo("insert", agentSpaceGrant)).toEqual([]);
    // Only the agent row and its token are written.
    expect(dbState.writes.map(tableOf)).toEqual(["agent", "api_token"]);
  });
});

describe("issueAgentToken", () => {
  it("revokes the active token and makes the issuer the owner", async () => {
    dbState.selectQueue.push([agentRow()]);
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
    dbState.selectQueue.push([agentRow()]);
    await revokeAgentToken("ws-1", "ag1");
    expect(dbState.writes.map((w) => [w.op, tableOf(w)])).toEqual([
      ["update", "api_token"],
    ]);
    expect(setOf(dbState.writes[0])).toHaveProperty("revokedAt");
  });
});

describe("updateAgent", () => {
  it("replaces grants and leaves tokens alone", async () => {
    dbState.selectQueue.push([agentRow()], [{ id: "s3" }]);
    await updateAgent({
      workspaceId: "ws-1",
      agentId: "ag1",
      scope: "read",
      grants: [{ spaceId: "s3", level: "full_access" }],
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
    dbState.selectQueue.push([agentRow()]);
    await setAgentImage("ws-1", "ag1", null);
    expect(setOf(dbState.writes[0])).toMatchObject({ image: null });
  });

  it("deleteAgent deletes only the agent row (cascade does the rest)", async () => {
    dbState.selectQueue.push([agentRow()]);
    await deleteAgent("ws-1", "ag1");
    expect(dbState.writes.map((w) => [w.op, tableOf(w)])).toEqual([
      ["delete", "agent"],
    ]);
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
