import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { agent, taskAgentAssignee } from "@/db/schema";
import {
  isSessionIdle,
  SESSION_LABEL_MAX_LENGTH,
  SESSION_NAME_MAX_LENGTH,
  SESSION_TOUCH_THROTTLE_MS,
  SESSIONS_PER_USER_PER_HOUR,
} from "@/lib/agent-limits";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { consumeRateLimits } from "@/lib/rate-limit-db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";

// One MCP connection = one disposable agent identity (an `agent` row with
// kind = 'session'). The connection is identified by the `Mcp-Session-Id` the
// route hands out on `initialize`: `<uuid>.<sig>`, signed and bound to the
// token so a leaked or foreign id does nothing. Sessions are created lazily, on
// the first tool call of a connection. A session carries identity only: access
// is always the token's (`Actor.agent` grants and `Actor.userId`).

export const SESSION_UNAVAILABLE_ERROR =
  "This connection has no agent session. Use an MCP client that keeps its session (Claude Code does), or an agent token.";
export const SESSION_NAME_ERROR = "Names are 1 to 60 characters.";
export const SESSION_LABEL_ERROR = "Keep the label under 200 characters.";
// Shown when a verified connection id was sent but its session could not be
// looked up or created: write tools are refused rather than run unattributed.
export const SESSION_ATTACH_ERROR =
  "Could not attach this connection's agent session. Try again.";

const MAX_CONNECTION_ID_LENGTH = 100;
const SIGNATURE_LENGTH = 22;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]+$/u;
const SESSION_WINDOW_MS = 3_600_000;
const NAME_SEPARATOR = " · ";

// ─── Connection ids ───────────────────────────────────────────────────────────

// Keyed by SHA-256 of "mcp-connection:" + APP_SECRET, so the key is not the
// secret itself and is unrelated to the keys other features derive from it.
function signingKey(): Buffer {
  return createHash("sha256")
    .update(`mcp-connection:${env.APP_SECRET}`)
    .digest();
}

function sign(tokenId: string, uuid: string): string {
  return createHmac("sha256", signingKey())
    .update(`${tokenId}:${uuid}`)
    .digest("base64url")
    .slice(0, SIGNATURE_LENGTH);
}

/** A fresh connection id for `initialize`: `<uuid>.<sig>`. Writes nothing. */
export function newConnectionId(tokenId: string): string {
  const uuid = randomUUID();
  return `${uuid}.${sign(tokenId, uuid)}`;
}

/**
 * The uuid inside a connection id, or null when the value is missing, too long,
 * malformed, or signed for another token or by another secret.
 */
export function verifyConnectionId(
  value: string | null,
  tokenId: string
): string | null {
  if (!value || value.length > MAX_CONNECTION_ID_LENGTH) {
    return null;
  }
  const parts = value.split(".");
  if (parts.length !== 2) {
    return null;
  }
  const [uuid, signature] = parts;
  if (
    !UUID_PATTERN.test(uuid) ||
    signature.length !== SIGNATURE_LENGTH ||
    !SIGNATURE_PATTERN.test(signature)
  ) {
    return null;
  }
  const expected = Buffer.from(sign(tokenId, uuid));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected)
    ? uuid
    : null;
}

// ─── Names ────────────────────────────────────────────────────────────────────

/**
 * "<named agent or token name> · <first 4 characters of the connection uuid>",
 * at most 60 characters. A long base is cut so the suffix always survives.
 */
export function defaultSessionName(
  actor: Actor,
  connectionUuid: string
): string {
  const suffix = `${NAME_SEPARATOR}${connectionUuid.slice(0, 4)}`;
  const base = (actor.agent?.name ?? actor.tokenName ?? "MCP session").trim();
  return `${base.slice(0, SESSION_NAME_MAX_LENGTH - suffix.length).trimEnd()}${suffix}`;
}

// Control characters and the marks that reorder or hide text (bidi overrides,
// embeddings, isolates, direction marks, the Arabic letter mark).
const BIDI_MARK_CODE_POINTS = [
  0x06_1c, // Arabic letter mark
  0x20_0e, // left-to-right mark
  0x20_0f, // right-to-left mark
  0x20_2a, // left-to-right embedding
  0x20_2b, // right-to-left embedding
  0x20_2c, // pop directional formatting
  0x20_2d, // left-to-right override
  0x20_2e, // right-to-left override
  0x20_66, // left-to-right isolate
  0x20_67, // right-to-left isolate
  0x20_68, // first strong isolate
  0x20_69, // pop directional isolate
];
const CONTROL_AND_BIDI = new RegExp(
  `[\\p{Cc}${BIDI_MARK_CODE_POINTS.map((c) => String.fromCodePoint(c)).join("")}]`,
  "gu"
);

// Names and labels are shown to other people next to an agent's work, so they
// cannot carry characters that disguise or break the line. Whitespace
// (including tabs and newlines) collapses to single spaces.
function cleanText(value: string): string {
  return value
    .replace(/\s+/gu, " ")
    .replace(CONTROL_AND_BIDI, "")
    .replace(/\s+/gu, " ")
    .trim();
}

// ─── Session rows ─────────────────────────────────────────────────────────────

type SessionRow = {
  id: string;
  name: string;
  label: string | null;
  parentAgentId: string | null;
  lastSeenAt: Date | null;
  firstWriteAt: Date | null;
};

function sessionOf(row: SessionRow): NonNullable<Actor["session"]> {
  return {
    id: row.id,
    name: row.name,
    label: row.label,
    parentAgentId: row.parentAgentId,
    hasWritten: row.firstWriteAt !== null,
  };
}

type Tx = Pick<typeof db, "select" | "update" | "insert">;

// Ends a session and clears the working state on its assignments (the
// assignments themselves stay). Returns the workspaces whose assignment rows
// changed, for the caller to refresh.
async function endSessionRows(
  tx: Tx,
  sessionId: string,
  now: Date
): Promise<string[]> {
  await tx
    .update(agent)
    .set({ endedAt: now, updatedAt: now })
    .where(and(eq(agent.id, sessionId), isNull(agent.endedAt)));
  const rows = await tx
    .select({ workspaceId: taskAgentAssignee.workspaceId })
    .from(taskAgentAssignee)
    .where(eq(taskAgentAssignee.agentId, sessionId));
  await tx
    .update(taskAgentAssignee)
    .set({ workingSince: null, note: null, updatedAt: now })
    .where(eq(taskAgentAssignee.agentId, sessionId));
  return [...new Set(rows.map((r) => r.workspaceId))];
}

// Fire-and-forget: a failed touch never fails the call. The WHERE carries the
// throttle too, so requests racing on one session write once.
function touchSession(row: SessionRow, now: Date) {
  const cutoff = new Date(now.getTime() - SESSION_TOUCH_THROTTLE_MS);
  if (row.lastSeenAt && row.lastSeenAt.getTime() >= cutoff.getTime()) {
    return;
  }
  Promise.resolve(
    db
      .update(agent)
      .set({ lastSeenAt: now, updatedAt: now })
      .where(
        and(
          eq(agent.id, row.id),
          or(isNull(agent.lastSeenAt), lt(agent.lastSeenAt, cutoff))
        )
      )
  ).catch((error) => {
    console.error(
      "[mcp] failed to touch the agent session",
      error instanceof Error ? error.name : "error"
    );
  });
}

async function sessionAllowed(actor: Actor): Promise<boolean> {
  try {
    const [decision] = await consumeRateLimits([
      {
        key: `mcp:session:${actor.userId}`,
        limit: SESSIONS_PER_USER_PER_HOUR,
        windowMs: SESSION_WINDOW_MS,
      },
    ]);
    if (decision?.ok) {
      return true;
    }
    console.info(
      `[mcp] session limit reached, running without a session user=${actor.userId}`
    );
  } catch (error) {
    console.error(
      `[mcp] session limiter failed, running without a session user=${actor.userId}`,
      error instanceof Error ? error.name : "error"
    );
  }
  return false;
}

// The connection's active session row, if any. A select only.
async function selectActiveSession(
  tokenId: string,
  connectionUuid: string
): Promise<SessionRow | undefined> {
  const [found] = await db
    .select({
      id: agent.id,
      name: agent.name,
      label: agent.label,
      parentAgentId: agent.parentAgentId,
      lastSeenAt: agent.lastSeenAt,
      firstWriteAt: agent.firstWriteAt,
    })
    .from(agent)
    .where(
      and(
        eq(agent.kind, "session"),
        eq(agent.tokenId, tokenId),
        eq(agent.connectionId, connectionUuid),
        isNull(agent.endedAt)
      )
    )
    .orderBy(desc(agent.createdAt))
    .limit(1);
  return found;
}

/**
 * The actor with this connection's active session attached, or the actor
 * unchanged when there is none. Reads only: it creates nothing, touches
 * nothing and spends no session budget (used by DELETE). An idle session that
 * has not been ended yet is returned, so the caller can end it.
 */
export async function findConnectionSession(
  actor: Actor,
  connectionUuid: string
): Promise<Actor> {
  const { tokenId } = actor;
  if (!tokenId) {
    return actor;
  }
  const found = await selectActiveSession(tokenId, connectionUuid);
  return found ? { ...actor, session: sessionOf(found) } : actor;
}

/**
 * The actor with this connection's session attached, creating the session on
 * first use. Over the hourly limit, or with the limiter down, the actor comes
 * back unchanged (the call then runs as the token). A database failure
 * (lookup, idle end or insert) throws: the caller decides, and the route
 * refuses write tools rather than let them run unattributed.
 *
 * Parallel first calls of one connection are safe: the unique index on active
 * (token_id, connection_id) lets one insert win, and the others reuse its row.
 */
export async function withConnectionSession(
  actor: Actor,
  connectionUuid: string,
  now: Date = new Date()
): Promise<Actor> {
  const { tokenId } = actor;
  if (!tokenId) {
    return actor;
  }
  const found = await selectActiveSession(tokenId, connectionUuid);
  if (found && isSessionIdle(found.lastSeenAt, now)) {
    await db.transaction((tx) => endSessionRows(tx, found.id, now));
  } else if (found) {
    touchSession(found, now);
    return { ...actor, session: sessionOf(found) };
  }

  // Only now, with a row about to be inserted, does it count against the
  // hourly limit.
  if (!(await sessionAllowed(actor))) {
    return actor;
  }
  const id = randomUUID();
  const name = defaultSessionName(actor, connectionUuid);
  const parentAgentId = actor.agent?.id ?? null;
  const inserted = await db
    .insert(agent)
    .values({
      id,
      kind: "session",
      workspaceId: actor.workspaceId,
      ownerUserId: actor.userId,
      name,
      image: null,
      scope: actor.scope,
      parentAgentId,
      tokenId,
      connectionId: connectionUuid,
      lastSeenAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: agent.id });
  if (inserted.length > 0) {
    return {
      ...actor,
      session: { id, name, label: null, parentAgentId, hasWritten: false },
    };
  }

  // A parallel call of the same connection inserted first: use its row.
  const winner = await selectActiveSession(tokenId, connectionUuid);
  if (!winner) {
    throw new Error("Agent session insert conflicted but no row was found");
  }
  return { ...actor, session: sessionOf(winner) };
}

// ─── Tools ────────────────────────────────────────────────────────────────────

export type StartSessionResult =
  | {
      ok: true;
      sessionId: string;
      name: string;
      label: string | null;
      renamed: boolean;
    }
  | { error: string };

/**
 * Names this connection's session. Before the session has written anything it
 * is renamed in place. After that the session ends and a new one starts on the
 * same connection, so a new name never rewrites past history.
 */
export async function startNamedSession(
  actor: Actor,
  input: { name?: string; label?: string },
  now: Date = new Date()
): Promise<StartSessionResult> {
  const current = actor.session;
  if (!current) {
    return { error: SESSION_UNAVAILABLE_ERROR };
  }

  let name: string | undefined;
  if (input.name !== undefined) {
    name = cleanText(input.name);
    if (name.length < 1 || name.length > SESSION_NAME_MAX_LENGTH) {
      return { error: SESSION_NAME_ERROR };
    }
  }
  let label: string | null | undefined;
  if (input.label !== undefined) {
    const cleaned = cleanText(input.label);
    if (cleaned.length > SESSION_LABEL_MAX_LENGTH) {
      return { error: SESSION_LABEL_ERROR };
    }
    label = cleaned === "" ? null : cleaned;
  }

  if (!current.hasWritten) {
    const nextName = name ?? current.name;
    const nextLabel = label === undefined ? current.label : label;
    // Guarded: if a write got in since the route read the session (its
    // first_write_at is set), nothing matches and the session is not renamed,
    // so past history keeps its name. Fall through to end-and-restart.
    const renamed = await db
      .update(agent)
      .set({ name: nextName, label: nextLabel, updatedAt: now })
      .where(and(eq(agent.id, current.id), isNull(agent.firstWriteAt)))
      .returning({ id: agent.id });
    if (renamed.length > 0) {
      return {
        ok: true,
        sessionId: current.id,
        name: nextName,
        label: nextLabel,
        renamed: true,
      };
    }
  }

  return db.transaction(async (tx): Promise<StartSessionResult> => {
    const [old] = await tx
      .select({
        tokenId: agent.tokenId,
        connectionId: agent.connectionId,
        workspaceId: agent.workspaceId,
        ownerUserId: agent.ownerUserId,
        scope: agent.scope,
        parentAgentId: agent.parentAgentId,
      })
      .from(agent)
      .where(and(eq(agent.id, current.id), eq(agent.kind, "session")))
      .limit(1);
    if (!(old?.tokenId && old.connectionId)) {
      return { error: SESSION_UNAVAILABLE_ERROR };
    }
    await endSessionRows(tx, current.id, now);
    const id = randomUUID();
    const nextName = name ?? defaultSessionName(actor, old.connectionId);
    const nextLabel = label ?? null;
    await tx.insert(agent).values({
      id,
      kind: "session",
      workspaceId: old.workspaceId,
      ownerUserId: old.ownerUserId,
      name: nextName,
      image: null,
      scope: old.scope,
      parentAgentId: old.parentAgentId,
      tokenId: old.tokenId,
      connectionId: old.connectionId,
      label: nextLabel,
      lastSeenAt: now,
    });
    return {
      ok: true,
      sessionId: id,
      name: nextName,
      label: nextLabel,
      renamed: false,
    };
  });
}

/**
 * Ends this connection's session now (`end_session`, HTTP DELETE). It stops
 * showing as working; its assignments stay. Ending twice is a no-op.
 */
export async function endConnectionSession(
  actor: Actor,
  now: Date = new Date()
): Promise<{ ok: true; ended: boolean }> {
  const current = actor.session;
  if (!current) {
    return { ok: true, ended: false };
  }
  const workspaceIds = await db.transaction((tx) =>
    endSessionRows(tx, current.id, now)
  );
  await Promise.all(
    workspaceIds.map((workspaceId) =>
      refreshWorkspace(workspaceId, [`/${workspaceId}/agents`])
    )
  );
  return { ok: true, ended: true };
}

/**
 * Stamps the session's first write, before the tool runs. Only sessions that
 * wrote are kept by the purge, so history never points at a deleted row.
 * Awaited, once per session: later calls see `hasWritten` and skip the write.
 */
export async function markSessionWrite(
  actor: Actor,
  now: Date = new Date()
): Promise<void> {
  const current = actor.session;
  if (!current || current.hasWritten) {
    return;
  }
  await db
    .update(agent)
    .set({ firstWriteAt: now, updatedAt: now })
    .where(and(eq(agent.id, current.id), isNull(agent.firstWriteAt)));
}
