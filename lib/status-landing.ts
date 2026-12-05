import { and, asc, eq, isNull, ne, or, sql } from "drizzle-orm";
import { listStatus } from "@/db/schema";
import type { db } from "@/lib/db";
import type { StatusRole } from "@/lib/status-templates";

// Server-side twins of `pickLandingStatus` / `pickDoneStatus`
// (lib/status-templates.ts): the same order, as one query, for callers that do
// not already hold the list's statuses. Use the pure pickers where the rows are
// loaded; use these in a service that has only a list id.
//
// Ties on `order_index` break by id with COLLATE "C" (code-unit order), the
// same as `<` on a string in the pure pickers. The database's default
// collation would order ids such as `a-b` and `ab` differently.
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
      sql`${listStatus.id} collate "C"`
    )
    .limit(1);
  return row?.id ?? null;
}

// The first status of the list that carries this role (board order). Null when
// no status has it: a list may have no `cancelled` status, for example.
export async function statusIdByRole(
  database: StatusDb,
  listId: string,
  role: StatusRole
): Promise<string | null> {
  const [row] = await database
    .select({ id: listStatus.id })
    .from(listStatus)
    .where(and(eq(listStatus.listId, listId), eq(listStatus.role, role)))
    .orderBy(asc(listStatus.orderIndex), sql`${listStatus.id} collate "C"`)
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
  return (await doneStatus(database, listId))?.id ?? null;
}

// The same pick, with the status's name (for an activity row) and role: a list
// with no `done` status falls back to its first CLOSED one, which may be
// `cancelled`. With `excludeCancelled` the fallback is the first CLOSED status
// whose role is not `cancelled` (a CLOSED status with no role counts); a list
// with none answers null.
export async function doneStatus(
  database: StatusDb,
  listId: string,
  options?: { excludeCancelled?: boolean }
): Promise<{ id: string; name: string; role: StatusRole | null } | null> {
  const [row] = await database
    .select({ id: listStatus.id, name: listStatus.name, role: listStatus.role })
    .from(listStatus)
    .where(
      and(
        eq(listStatus.listId, listId),
        eq(listStatus.type, "CLOSED"),
        options?.excludeCancelled
          ? or(isNull(listStatus.role), ne(listStatus.role, "cancelled"))
          : undefined
      )
    )
    .orderBy(
      sql`case when ${listStatus.role} = 'done' then 0 else 1 end`,
      asc(listStatus.orderIndex),
      sql`${listStatus.id} collate "C"`
    )
    .limit(1);
  return row ? { id: row.id, name: row.name, role: row.role ?? null } : null;
}
