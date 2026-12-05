import { and, eq, inArray, isNull, lt, notExists, sql } from "drizzle-orm";
import {
  activityLog,
  agent,
  comment,
  notification,
  task,
  taskAgentAssignee,
} from "@/db/schema";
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
          and(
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
            ),
            // After waiting on a row lock, an UPDATE re-checks only its own
            // WHERE, not the subquery: repeat the conditions so a session
            // touched since the subquery ran is not ended.
            eq(agent.kind, "session"),
            isNull(agent.endedAt),
            lt(agent.lastSeenAt, cutoff)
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

// True when no assignment and no comment, activity row, notification or task
// reporter points at the agent row. Each column has an index (partial, on the
// rows that name an agent), so these are index probes, not table scans.
function notReferenced() {
  const one = sql`1`;
  return and(
    notExists(
      db
        .select({ one })
        .from(taskAgentAssignee)
        .where(eq(taskAgentAssignee.agentId, agent.id))
    ),
    notExists(
      db.select({ one }).from(comment).where(eq(comment.agentId, agent.id))
    ),
    notExists(
      db
        .select({ one })
        .from(activityLog)
        .where(eq(activityLog.agentId, agent.id))
    ),
    notExists(
      db
        .select({ one })
        .from(notification)
        .where(eq(notification.actorAgentId, agent.id))
    ),
    notExists(
      db.select({ one }).from(task).where(eq(task.reporterAgentId, agent.id))
    )
  );
}

/**
 * Deletes sessions that never wrote (first_write_at is null) once
 * SESSION_PURGE_AFTER_MS has passed since they ended, or since they were last
 * seen when they never ended. Sessions that wrote are kept.
 *
 * `first_write_at` is set before a write tool runs, so it is the fast first
 * filter. The delete also refuses any session that history still names, even
 * if a write path forgot to set it: the FK on task_agent_assignee would
 * silently cascade, and the other four columns are plain text, so a deleted
 * session would leave comments with no author name.
 */
export async function purgeWritelessSessions(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - SESSION_PURGE_AFTER_MS);
  let total = 0;
  for (let batch = 0; batch < SESSION_SWEEP_MAX_BATCHES; batch++) {
    const rows = await db
      .delete(agent)
      .where(
        and(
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
                  notReferenced()
                )
              )
              .limit(SESSION_SWEEP_BATCH)
          ),
          // Repeated on the delete itself: a session that wrote since the
          // subquery ran must not be deleted (see the endIdleSessions note).
          eq(agent.kind, "session"),
          isNull(agent.firstWriteAt)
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
