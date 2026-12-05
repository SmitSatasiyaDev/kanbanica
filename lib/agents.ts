import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import {
  agent,
  agentSpaceGrant,
  apiToken,
  space,
  user,
  workspace,
} from "@/db/schema";
import {
  AGENT_GRANT_LEVELS,
  MAX_AGENTS_PER_WORKSPACE,
} from "@/lib/agent-constants";
import type { TokenExpiryDays } from "@/lib/api-token";
import {
  generateToken,
  hashToken,
  TOKEN_PREFIX,
  tokenEligibleWorkspaces,
} from "@/lib/api-token";
import { db } from "@/lib/db";
import type { SpaceLevel } from "@/lib/permissions";
import { parseTokenScope, type TokenScope } from "@/lib/token-scopes";

// Workspace agents: named identities that act through their own API token on
// behalf of an owner (see docs/mcp.md). Only workspace Owners and Admins manage
// them; the server actions in app/actions/agent.ts do that check. Every
// function here loads the agent by id AND workspace, so an id from another
// workspace answers NOT_FOUND. The plain token leaves this module once, at
// creation or re-issue, and is never stored: only its SHA-256 hash is.
//
// The `agent` table also holds disposable sessions (kind = 'session'). Every
// query here names `kind = 'agent'`, so sessions never count toward the cap,
// never collide with names and never appear in Settings.

export {
  AGENT_GRANT_LEVELS,
  AGENT_NAME_MAX_LENGTH,
  type GrantLevel,
  MAX_AGENTS_PER_WORKSPACE,
} from "@/lib/agent-constants";

const NAME_UNIQUE_CONSTRAINT = "agent_workspace_name_unique";

export type AgentGrant = { spaceId: string; level: SpaceLevel };

export type AgentErrorCode =
  | "NOT_FOUND"
  | "NAME_TAKEN"
  | "LIMIT_REACHED"
  | "INVALID_GRANT"
  | "OWNER_NOT_ELIGIBLE";

export class AgentError extends Error {
  readonly code: AgentErrorCode;
  constructor(code: AgentErrorCode, options?: { cause?: unknown }) {
    super(code, options);
    this.name = "AgentError";
    this.code = code;
  }
}

export interface AgentSummary {
  createdAt: Date;
  grants: AgentGrant[];
  id: string;
  image: string | null;
  name: string;
  ownerName: string | null;
  ownerUserId: string;
  scope: TokenScope;
  // The active (not revoked) token. An expired one is still returned.
  token: {
    id: string;
    tokenPrefix: string;
    expiresAt: Date | null;
    lastUsedAt: Date | null;
    createdAt: Date;
  } | null;
}

type AgentRow = typeof agent.$inferSelect;

// A named agent always has a workspace; only sessions can be without one.
function namedAgentWorkspaceId(row: AgentRow): string {
  if (!row.workspaceId) {
    throw new AgentError("NOT_FOUND");
  }
  return row.workspaceId;
}

async function loadAgent(
  workspaceId: string,
  agentId: string
): Promise<AgentRow> {
  const [row] = await db
    .select()
    .from(agent)
    .where(
      and(
        eq(agent.id, agentId),
        eq(agent.workspaceId, workspaceId),
        eq(agent.kind, "agent")
      )
    )
    .limit(1);
  if (!row) {
    throw new AgentError("NOT_FOUND");
  }
  return row;
}

/** What an audit entry needs to know about an agent. */
export interface AgentAuditInfo {
  grantCount: number;
  name: string;
  scope: TokenScope;
}

async function countGrants(agentId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(agentSpaceGrant)
    .where(eq(agentSpaceGrant.agentId, agentId));
  return row?.n ?? 0;
}

// The agent's details (NOT_FOUND when it is not in this workspace), read before
// the change so a deleted agent's details are not lost.
async function loadAgentInfo(
  workspaceId: string,
  agentId: string
): Promise<AgentAuditInfo> {
  const row = await loadAgent(workspaceId, agentId);
  return {
    name: row.name,
    scope: parseTokenScope(row.scope),
    grantCount: await countGrants(agentId),
  };
}

async function assertOwnerEligible(workspaceId: string, ownerUserId: string) {
  const eligible = await tokenEligibleWorkspaces(ownerUserId);
  if (!eligible.some((w) => w.id === workspaceId)) {
    throw new AgentError("OWNER_NOT_ELIGIBLE");
  }
}

// Names are unique per workspace ignoring case. The unique index is the
// backstop for a race between this check and the write.
async function assertNameFree(
  workspaceId: string,
  name: string,
  excludeAgentId?: string
) {
  const conditions = [
    eq(agent.workspaceId, workspaceId),
    eq(agent.kind, "agent"),
    eq(sql`lower(${agent.name})`, name.toLowerCase()),
  ];
  if (excludeAgentId) {
    conditions.push(ne(agent.id, excludeAgentId));
  }
  const [taken] = await db
    .select({ id: agent.id })
    .from(agent)
    .where(and(...conditions))
    .limit(1);
  if (taken) {
    throw new AgentError("NAME_TAKEN");
  }
}

async function assertGrants(workspaceId: string, grants: AgentGrant[]) {
  if (grants.length === 0) {
    return;
  }
  const ids = grants.map((g) => g.spaceId);
  if (
    new Set(ids).size !== ids.length ||
    grants.some((g) => !AGENT_GRANT_LEVELS.includes(g.level))
  ) {
    throw new AgentError("INVALID_GRANT");
  }
  const found = await db
    .select({ id: space.id })
    .from(space)
    .where(and(eq(space.workspaceId, workspaceId), inArray(space.id, ids)));
  if (found.length !== ids.length) {
    throw new AgentError("INVALID_GRANT");
  }
}

// A Postgres unique violation on the name index. Drizzle wraps driver errors
// and keeps the original in `cause`.
function isNameConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 3; depth += 1) {
    const e = current as {
      code?: unknown;
      constraint?: unknown;
      constraint_name?: unknown;
      cause?: unknown;
    };
    if (e.code === "23505") {
      return (e.constraint ?? e.constraint_name) === NAME_UNIQUE_CONSTRAINT;
    }
    current = e.cause;
  }
  return false;
}

function grantRows(agentId: string, grants: AgentGrant[], now: Date) {
  return grants.map((g) => ({
    id: randomUUID(),
    agentId,
    spaceId: g.spaceId,
    level: g.level,
    createdAt: now,
    updatedAt: now,
  }));
}

// Only the hash goes in the row; the plain token is returned to the caller.
function newTokenRow(
  a: AgentRow,
  ownerUserId: string,
  expiresInDays: TokenExpiryDays,
  now: Date
) {
  const token = generateToken();
  const row = {
    id: randomUUID(),
    userId: ownerUserId,
    agentId: a.id,
    workspaceId: namedAgentWorkspaceId(a),
    name: a.name,
    scope: a.scope,
    tokenHash: hashToken(token),
    tokenPrefix: token.slice(TOKEN_PREFIX.length, TOKEN_PREFIX.length + 8),
    expiresAt:
      expiresInDays === null
        ? null
        : new Date(now.getTime() + expiresInDays * 86_400_000),
    createdAt: now,
    updatedAt: now,
  };
  return { token, row };
}

/** The workspace's agents in name order, each with grants and its active token. */
export async function listAgents(workspaceId: string): Promise<AgentSummary[]> {
  const agents = await db
    .select({
      id: agent.id,
      name: agent.name,
      image: agent.image,
      scope: agent.scope,
      ownerUserId: agent.ownerUserId,
      ownerName: user.name,
      createdAt: agent.createdAt,
    })
    .from(agent)
    .leftJoin(user, eq(agent.ownerUserId, user.id))
    .where(and(eq(agent.workspaceId, workspaceId), eq(agent.kind, "agent")))
    .orderBy(asc(sql`lower(${agent.name})`));
  if (agents.length === 0) {
    return [];
  }
  const ids = agents.map((a) => a.id);

  const grantRowsFound = await db
    .select({
      agentId: agentSpaceGrant.agentId,
      spaceId: agentSpaceGrant.spaceId,
      level: agentSpaceGrant.level,
    })
    .from(agentSpaceGrant)
    .where(inArray(agentSpaceGrant.agentId, ids));

  const tokenRows = await db
    .select({
      id: apiToken.id,
      agentId: apiToken.agentId,
      tokenPrefix: apiToken.tokenPrefix,
      expiresAt: apiToken.expiresAt,
      lastUsedAt: apiToken.lastUsedAt,
      createdAt: apiToken.createdAt,
    })
    .from(apiToken)
    .where(and(inArray(apiToken.agentId, ids), isNull(apiToken.revokedAt)))
    .orderBy(desc(apiToken.createdAt));

  return agents.map((a) => {
    const active = tokenRows.find((t) => t.agentId === a.id);
    return {
      id: a.id,
      name: a.name,
      image: a.image,
      scope: parseTokenScope(a.scope),
      ownerUserId: a.ownerUserId,
      ownerName: a.ownerName,
      grants: grantRowsFound
        .filter((g) => g.agentId === a.id)
        .map((g) => ({ spaceId: g.spaceId, level: g.level as SpaceLevel })),
      token: active
        ? {
            id: active.id,
            tokenPrefix: active.tokenPrefix,
            expiresAt: active.expiresAt,
            lastUsedAt: active.lastUsedAt,
            createdAt: active.createdAt,
          }
        : null,
      createdAt: a.createdAt,
    };
  });
}

/** Creates an agent, its grants and its first token. Returns the plain token once. */
export async function createAgent(i: {
  workspaceId: string;
  ownerUserId: string;
  name: string;
  scope: TokenScope;
  grants: AgentGrant[];
  expiresInDays: TokenExpiryDays;
}): Promise<{ agentId: string; token: string; tokenPrefix: string }> {
  await assertOwnerEligible(i.workspaceId, i.ownerUserId);

  const name = i.name.trim();
  await assertNameFree(i.workspaceId, name);
  await assertGrants(i.workspaceId, i.grants);

  const now = new Date();
  const agentId = randomUUID();
  const row: AgentRow = {
    id: agentId,
    workspaceId: i.workspaceId,
    ownerUserId: i.ownerUserId,
    name,
    image: null,
    scope: i.scope,
    kind: "agent",
    parentAgentId: null,
    tokenId: null,
    connectionId: null,
    label: null,
    lastSeenAt: null,
    endedAt: null,
    firstWriteAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const { token, row: tokenRow } = newTokenRow(
    row,
    i.ownerUserId,
    i.expiresInDays,
    now
  );

  try {
    await db.transaction(async (tx) => {
      // Lock the workspace row (as requireTaskCapacity does) so two creates
      // serialize and the count below includes the other one's agent.
      await tx
        .select({ id: workspace.id })
        .from(workspace)
        .where(eq(workspace.id, i.workspaceId))
        .for("update");
      const [existing] = await tx
        .select({ n: count() })
        .from(agent)
        .where(
          and(eq(agent.workspaceId, i.workspaceId), eq(agent.kind, "agent"))
        );
      if ((existing?.n ?? 0) >= MAX_AGENTS_PER_WORKSPACE) {
        throw new AgentError("LIMIT_REACHED");
      }
      await tx.insert(agent).values(row);
      if (i.grants.length > 0) {
        await tx
          .insert(agentSpaceGrant)
          .values(grantRows(agentId, i.grants, now));
      }
      await tx.insert(apiToken).values(tokenRow);
    });
  } catch (error) {
    if (isNameConflict(error)) {
      throw new AgentError("NAME_TAKEN", { cause: error });
    }
    throw error;
  }

  return { agentId, token, tokenPrefix: tokenRow.tokenPrefix };
}

/**
 * Renames, changes scope, or replaces the whole grant set. A rename also
 * renames the agent's token rows; nothing else touches tokens. Returns the
 * agent as it is after the update, plus the name it had before, for the audit
 * entry.
 */
export async function updateAgent(i: {
  workspaceId: string;
  agentId: string;
  name?: string;
  scope?: TokenScope;
  grants?: AgentGrant[];
}): Promise<AgentAuditInfo & { previousName: string }> {
  const current = await loadAgent(i.workspaceId, i.agentId);

  const name = i.name?.trim();
  if (name !== undefined) {
    await assertNameFree(i.workspaceId, name, i.agentId);
  }
  if (i.grants) {
    await assertGrants(i.workspaceId, i.grants);
  }
  const grantCount = i.grants ? i.grants.length : await countGrants(i.agentId);

  const now = new Date();
  try {
    await db.transaction(async (tx) => {
      await tx
        .update(agent)
        .set({
          ...(name !== undefined && { name }),
          ...(i.scope !== undefined && { scope: i.scope }),
          updatedAt: now,
        })
        .where(
          and(
            eq(agent.id, i.agentId),
            eq(agent.workspaceId, i.workspaceId),
            eq(agent.kind, "agent")
          )
        );
      // The token rows keep the agent's name, so a rename carries over to all
      // of them (revoked ones too) in the same transaction.
      if (name !== undefined) {
        await tx
          .update(apiToken)
          .set({ name, updatedAt: now })
          .where(eq(apiToken.agentId, i.agentId));
      }
      if (i.grants) {
        await tx
          .delete(agentSpaceGrant)
          .where(eq(agentSpaceGrant.agentId, i.agentId));
        if (i.grants.length > 0) {
          await tx
            .insert(agentSpaceGrant)
            .values(grantRows(i.agentId, i.grants, now));
        }
      }
    });
  } catch (error) {
    if (isNameConflict(error)) {
      throw new AgentError("NAME_TAKEN", { cause: error });
    }
    throw error;
  }

  return {
    previousName: current.name,
    name: name ?? current.name,
    scope: i.scope ?? parseTokenScope(current.scope),
    grantCount,
  };
}

/**
 * Revokes the agent's active token, issues a new one and makes `ownerUserId`
 * the agent's owner, all in one transaction. Returns the plain token once, and
 * the agent's details for the audit entry.
 */
export async function issueAgentToken(i: {
  workspaceId: string;
  agentId: string;
  ownerUserId: string;
  expiresInDays: TokenExpiryDays;
}): Promise<{ token: string; tokenPrefix: string } & AgentAuditInfo> {
  // Not found before not eligible. The audit info comes from the locked row
  // below, so a rename or scope change while this waited is not lost.
  await loadAgent(i.workspaceId, i.agentId);
  await assertOwnerEligible(i.workspaceId, i.ownerUserId);

  const now = new Date();
  return db.transaction(async (tx) => {
    // Lock the agent row first: two concurrent re-issues then run one after
    // the other, and the second revokes the first's new token instead of both
    // leaving a live token behind.
    const [locked] = await tx
      .select()
      .from(agent)
      .where(
        and(
          eq(agent.id, i.agentId),
          eq(agent.workspaceId, i.workspaceId),
          eq(agent.kind, "agent")
        )
      )
      .for("update");
    if (!locked) {
      throw new AgentError("NOT_FOUND");
    }
    const { token, row } = newTokenRow(
      locked,
      i.ownerUserId,
      i.expiresInDays,
      now
    );
    await tx
      .update(apiToken)
      .set({ revokedAt: now, updatedAt: now })
      .where(and(eq(apiToken.agentId, i.agentId), isNull(apiToken.revokedAt)));
    await tx.insert(apiToken).values(row);
    await tx
      .update(agent)
      .set({ ownerUserId: i.ownerUserId, updatedAt: now })
      .where(and(eq(agent.id, i.agentId), eq(agent.kind, "agent")));
    const [grants] = await tx
      .select({ n: count() })
      .from(agentSpaceGrant)
      .where(eq(agentSpaceGrant.agentId, i.agentId));
    return {
      token,
      tokenPrefix: row.tokenPrefix,
      name: locked.name,
      scope: parseTokenScope(locked.scope),
      grantCount: grants?.n ?? 0,
    };
  });
}

// Takes the agent row lock first, in a transaction, as issueAgentToken does:
// a revoke can then not run between a re-issue's revoke-old and insert-new and
// leave the new token live.
export async function revokeAgentToken(
  workspaceId: string,
  agentId: string
): Promise<AgentAuditInfo> {
  const now = new Date();
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(agent)
      .where(
        and(
          eq(agent.id, agentId),
          eq(agent.workspaceId, workspaceId),
          eq(agent.kind, "agent")
        )
      )
      .for("update");
    if (!locked) {
      throw new AgentError("NOT_FOUND");
    }
    const [grants] = await tx
      .select({ n: count() })
      .from(agentSpaceGrant)
      .where(eq(agentSpaceGrant.agentId, agentId));
    await tx
      .update(apiToken)
      .set({ revokedAt: now, updatedAt: now })
      .where(and(eq(apiToken.agentId, agentId), isNull(apiToken.revokedAt)));
    return {
      name: locked.name,
      scope: parseTokenScope(locked.scope),
      grantCount: grants?.n ?? 0,
    };
  });
}

export async function getAgentImage(
  workspaceId: string,
  agentId: string
): Promise<string | null> {
  return (await loadAgent(workspaceId, agentId)).image;
}

// Locks the agent row, reads the image it had and writes the new key, in one
// transaction. Returns the previous key: two concurrent uploads serialize here,
// so each one deletes exactly the file it replaced and none is left behind.
export async function setAgentImage(
  workspaceId: string,
  agentId: string,
  key: string | null
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ image: agent.image })
      .from(agent)
      .where(
        and(
          eq(agent.id, agentId),
          eq(agent.workspaceId, workspaceId),
          eq(agent.kind, "agent")
        )
      )
      .for("update");
    if (!locked) {
      throw new AgentError("NOT_FOUND");
    }
    await tx
      .update(agent)
      .set({ image: key, updatedAt: new Date() })
      .where(
        and(
          eq(agent.id, agentId),
          eq(agent.workspaceId, workspaceId),
          eq(agent.kind, "agent")
        )
      );
    return locked.image;
  });
}

/**
 * Hard delete. The FK cascade removes the agent's grants and tokens. Returns
 * what the agent was, since the row is gone afterwards.
 */
export async function deleteAgent(
  workspaceId: string,
  agentId: string
): Promise<AgentAuditInfo> {
  const info = await loadAgentInfo(workspaceId, agentId);
  await db
    .delete(agent)
    .where(
      and(
        eq(agent.id, agentId),
        eq(agent.workspaceId, workspaceId),
        eq(agent.kind, "agent")
      )
    );
  return info;
}
