import { count, desc, eq, gte } from "drizzle-orm";
import {
  auditLogs,
  emailOutbox,
  supportTicket,
  task,
  user,
  workspace,
} from "@/db/schema";
import { db } from "@/lib/db";
import { notDeleted } from "@/lib/task-visibility";

export interface OrbitAuditRow {
  action: string;
  actorEmail: string | null;
  actorId: string | null;
  createdAt: Date;
  description: string;
  entityId: string | null;
  entityType: string;
  id: string;
}

export interface OrbitOverview {
  newSignupsThisMonth: number;
  newSignupsToday: number;
  openTickets: number;
  outboxEmails: number;
  recentActivity: OrbitAuditRow[];
  totalTasks: number;
  totalUsers: number;
  totalWorkspaces: number;
}

const RECENT_ACTIVITY_LIMIT = 20;

/** The start of today and of this month, both at UTC midnight. */
export function signupWindows(now: Date): {
  todayStart: Date;
  monthStart: Date;
} {
  return {
    todayStart: new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    ),
    monthStart: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
  };
}

/** The numbers on the Orbit overview. The old dashboard route's queries. */
export async function getOrbitOverview(
  now: Date = new Date()
): Promise<OrbitOverview> {
  const { todayStart, monthStart } = signupWindows(now);

  const [
    [totalUsersRow],
    [totalWorkspacesRow],
    [totalTasksRow],
    [openTicketsRow],
    [newTodayRow],
    [newMonthRow],
    [outboxRow],
    recentActivity,
  ] = await Promise.all([
    db.select({ count: count() }).from(user),
    db.select({ count: count() }).from(workspace),
    db.select({ count: count() }).from(task).where(notDeleted()),
    db
      .select({ count: count() })
      .from(supportTicket)
      .where(eq(supportTicket.status, "OPEN")),
    db
      .select({ count: count() })
      .from(user)
      .where(gte(user.createdAt, todayStart)),
    db
      .select({ count: count() })
      .from(user)
      .where(gte(user.createdAt, monthStart)),
    db.select({ count: count() }).from(emailOutbox),
    db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        actorId: auditLogs.actorId,
        actorEmail: auditLogs.actorEmail,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        description: auditLogs.description,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(RECENT_ACTIVITY_LIMIT),
  ]);

  return {
    totalUsers: totalUsersRow.count,
    totalWorkspaces: totalWorkspacesRow.count,
    totalTasks: totalTasksRow.count,
    openTickets: openTicketsRow.count,
    newSignupsToday: newTodayRow.count,
    newSignupsThisMonth: newMonthRow.count,
    outboxEmails: outboxRow.count,
    recentActivity,
  };
}
