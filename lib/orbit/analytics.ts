import { and, count, gte, sql } from "drizzle-orm";
import { comment, space, task } from "@/db/schema";
import { db } from "@/lib/db";
import { notDeleted } from "@/lib/task-visibility";

const WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DailyCount {
  count: number;
  date: string;
}

export interface FeatureUsage {
  commentsPerDay: DailyCount[];
  spacesPerDay: DailyCount[];
  tasksPerDay: DailyCount[];
  totals: { tasks: number; comments: number; spaces: number };
}

/** The first instant of the analytics window: 30 days before `now`. */
export function analyticsWindowStart(now: Date): Date {
  return new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
}

/** Platform usage for the last 30 days. The old feature-usage route's queries. */
export async function getFeatureUsage(
  now: Date = new Date()
): Promise<FeatureUsage> {
  const thirtyDaysAgo = analyticsWindowStart(now);

  const [tasksPerDay, commentsPerDay, spacesPerDay, totals] = await Promise.all(
    [
      db
        .select({
          date: sql<string>`date_trunc('day', ${task.createdAt})::date`,
          count: count(),
        })
        .from(task)
        .where(and(gte(task.createdAt, thirtyDaysAgo), notDeleted()))
        .groupBy(sql`date_trunc('day', ${task.createdAt})::date`)
        .orderBy(sql`date_trunc('day', ${task.createdAt})::date`),
      db
        .select({
          date: sql<string>`date_trunc('day', ${comment.createdAt})::date`,
          count: count(),
        })
        .from(comment)
        .where(gte(comment.createdAt, thirtyDaysAgo))
        .groupBy(sql`date_trunc('day', ${comment.createdAt})::date`)
        .orderBy(sql`date_trunc('day', ${comment.createdAt})::date`),
      db
        .select({
          date: sql<string>`date_trunc('day', ${space.createdAt})::date`,
          count: count(),
        })
        .from(space)
        .where(gte(space.createdAt, thirtyDaysAgo))
        .groupBy(sql`date_trunc('day', ${space.createdAt})::date`)
        .orderBy(sql`date_trunc('day', ${space.createdAt})::date`),
      Promise.all([
        db
          .select({ count: count() })
          .from(task)
          .where(notDeleted())
          .then((r) => r[0].count),
        db
          .select({ count: count() })
          .from(comment)
          .then((r) => r[0].count),
        db
          .select({ count: count() })
          .from(space)
          .then((r) => r[0].count),
      ]),
    ]
  );

  return {
    tasksPerDay,
    commentsPerDay,
    spacesPerDay,
    totals: {
      tasks: totals[0],
      comments: totals[1],
      spaces: totals[2],
    },
  };
}
