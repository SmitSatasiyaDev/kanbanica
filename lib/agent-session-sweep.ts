import { and, eq, inArray, isNull, lt, notExists, sql } from "drizzle-orm";
import { agent, taskAgentAssignee } from "@/db/schema";
import {
  SESSION_IDLE_END_MS,
  SESSION_PURGE_AFTER_MS,
  SESSION_SWEEP_BATCH,
  SESSION_SWEEP_MAX_BATCHES,
} from "@/lib/agent-limits";
import { db } from "@/lib/db";

export type SweepStats = { ended: number; purged: number; batches: number };

// Housekeeping for disposable agent sessions (agent.kind = 'session'). Every
// query here filters on kind = 'session', so named agents are never touched.
// Both steps work in batches of SESSION_SWEEP_BATCH rows, at most
// SESSION_SWEEP_MAX_BATCHES per run; a backlog is finished by the next run.

/**
 * Ends sessions not seen for SESSION_IDLE_END_MS and clears the "working now"
 * state on their task assignments. The assignment rows stay.
 */
export async function endIdleSessions(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - SESSION_IDLE_END_MS);
  let total = 0;
  for (let batch = 0; batch < SESSION_SWEEP_MAX_BATCHES; batch++) {
    const ended = await db.transaction(async (tx) => {
      const rows = await tx
        .update(agent)
        .set({ endedAt: now, updatedAt: now })
        .where(
          inArray(
            agent.id,
            db
              .select({ id: agent.id })
              .from(agent)
              .where(
                and(
                  eq(agent.kind, "session"),
                  isNull(agent.endedAt),
                  lt(agent.lastSeenAt, cutoff)
                )
              )
              .limit(SESSION_SWEEP_BATCH)
          )
        )
        .returning({ id: agent.id });
      if (rows.length > 0) {
        await tx
          .update(taskAgentAssignee)
          .set({ workingSince: null, note: null, updatedAt: now })
          .where(
            inArray(
              taskAgentAssignee.agentId,
              rows.map((r) => r.id)
            )
          );
      }
      return rows.length;
    });
    total += ended;
    if (ended < SESSION_SWEEP_BATCH) {
      break;
    }
  }
  return total;
}

/**
 * Deletes sessions that never wrote (first_write_at is null) once
 * SESSION_PURGE_AFTER_MS has passed since they ended, or since they were last
 * seen when they never ended. Sessions that wrote are kept.
 *
 * `first_write_at` is set before a write tool runs, and only a session that
 * wrote can author a comment, activity row or notification, report a task or
 * hold an assignment. So `first_write_at is null` is what keeps history safe.
 * The assignment is also checked here (task_agent_assignee.agent_id is
 * indexed, and the FK cascades, so a miss would silently drop the row). The
 * comment, activity_log, notification and task columns are not checked: they
 * have no index on the agent id, and an anti-join against them reads those
 * four tables in full on every run.
 */
export async function purgeWritelessSessions(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - SESSION_PURGE_AFTER_MS);
  let total = 0;
  for (let batch = 0; batch < SESSION_SWEEP_MAX_BATCHES; batch++) {
    const rows = await db
      .delete(agent)
      .where(
        inArray(
          agent.id,
          db
            .select({ id: agent.id })
            .from(agent)
            .where(
              and(
                eq(agent.kind, "session"),
                isNull(agent.firstWriteAt),
                // Not a column, so Drizzle does not serialize a Date for us
                // and postgres-js rejects a raw Date: bind an ISO string.
                lt(
                  sql`coalesce(${agent.endedAt}, ${agent.lastSeenAt})`,
                  cutoff.toISOString()
                ),
                notExists(
                  db
                    .select({ one: sql`1` })
                    .from(taskAgentAssignee)
                    .where(eq(taskAgentAssignee.agentId, agent.id))
                )
              )
            )
            .limit(SESSION_SWEEP_BATCH)
        )
      )
      .returning({ id: agent.id });
    total += rows.length;
    if (rows.length < SESSION_SWEEP_BATCH) {
      break;
    }
  }
  return total;
}

/** One sweep: end idle sessions, then purge the ones that never wrote. */
export async function sweepAgentSessions(
  now: Date = new Date()
): Promise<SweepStats> {
  const ended = await endIdleSessions(now);
  const purged = await purgeWritelessSessions(now);
  // Every batch but the last is full, so the non-empty batch count follows
  // from the row counts.
  const batches =
    Math.ceil(ended / SESSION_SWEEP_BATCH) +
    Math.ceil(purged / SESSION_SWEEP_BATCH);
  return { ended, purged, batches };
}
