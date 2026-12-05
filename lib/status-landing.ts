import { and, asc, eq, sql } from "drizzle-orm";
import { listStatus } from "@/db/schema";
import type { db } from "@/lib/db";

// Server-side twins of `pickLandingStatus` / `pickDoneStatus`
// (lib/status-templates.ts): the same order, as one query, for callers that do
// not already hold the list's statuses. Use the pure pickers where the rows are
// loaded; use these in a service that has only a list id.
type StatusDb = Pick<typeof db, "select">;

// The status a task created without one lands in: the first with role `todo`
// (board order), else the first OPEN, else the first. Null when the list has no
// statuses.
export async function landingStatusId(
  database: StatusDb,
  listId: string
): Promise<string | null> {
  const [row] = await database
    .select({ id: listStatus.id })
    .from(listStatus)
    .where(eq(listStatus.listId, listId))
    .orderBy(
      sql`case when ${listStatus.role} = 'todo' then 0 when ${listStatus.type} = 'OPEN' then 1 else 2 end`,
      asc(listStatus.orderIndex),
      asc(listStatus.id)
    )
    .limit(1);
  return row?.id ?? null;
}

// The status a finished task moves to: the first CLOSED status with role `done`
// (board order), else the first CLOSED status. Null when the list has no CLOSED
// status.
export async function doneStatusId(
  database: StatusDb,
  listId: string
): Promise<string | null> {
  const [row] = await database
    .select({ id: listStatus.id })
    .from(listStatus)
    .where(and(eq(listStatus.listId, listId), eq(listStatus.type, "CLOSED")))
    .orderBy(
      sql`case when ${listStatus.role} = 'done' then 0 else 1 end`,
      asc(listStatus.orderIndex),
      asc(listStatus.id)
    )
    .limit(1);
  return row?.id ?? null;
}
