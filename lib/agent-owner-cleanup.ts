import type { SQL } from "drizzle-orm";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { agent, taskAgentAssignee } from "@/db/schema";
import type { db } from "@/lib/db";

// Cut-offs for the agents (sessions and named agents) a user owns, for the two
// places that take a person's access away: removing them from a workspace and
// deleting their account. An agent identity keeps working on its token's
// authority, so when that authority goes its "Working now" claims must go too.
// The assignment rows stay, as they do for any ended session.

type Tx = Pick<typeof db, "update">;

/**
 * Clears the "working now" state (`working_since`, `note`) on the task
 * assignments of every agent the user owns, in one workspace when `workspaceId`
 * is given, everywhere otherwise. Call it inside the transaction that takes the
 * access away; the caller refreshes the workspace.
 */
export async function clearOwnedAgentClaims(
  tx: Tx,
  userId: string,
  now: Date,
  workspaceId?: string
): Promise<void> {
  // Built without a connection, so it can sit inside the UPDATE as a subquery.
  const owned = new QueryBuilder()
    .select({ id: agent.id })
    .from(agent)
    .where(eq(agent.ownerUserId, userId));
  const conditions: SQL[] = [];
  if (workspaceId) {
    conditions.push(eq(taskAgentAssignee.workspaceId, workspaceId));
  }
  conditions.push(
    isNotNull(taskAgentAssignee.workingSince),
    inArray(taskAgentAssignee.agentId, owned)
  );
  await tx
    .update(taskAgentAssignee)
    .set({ workingSince: null, note: null, updatedAt: now })
    .where(and(...conditions));
}

/**
 * Ends the user's agent sessions that are still active. Named agents
 * (`kind = 'agent'`) are workspace data and are never ended here.
 */
export async function endOwnedSessions(
  tx: Tx,
  userId: string,
  now: Date
): Promise<void> {
  await tx
    .update(agent)
    .set({ endedAt: now, updatedAt: now })
    .where(
      and(
        eq(agent.ownerUserId, userId),
        eq(agent.kind, "session"),
        isNull(agent.endedAt)
      )
    );
}
