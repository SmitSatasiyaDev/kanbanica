import { createId } from "@paralleldrive/cuid2";
import { and, asc, count, eq, isNotNull, max, ne, or, sql } from "drizzle-orm";
import { list, listStatus, task } from "@/db/schema";
import { db } from "@/lib/db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";
import { READ_ONLY_ERROR } from "@/lib/services/actor";
import { actorCanAccessSpace } from "@/lib/services/actor-access";
import {
  resolveListContext,
  resolveStatusContext,
} from "@/lib/services/resource-context";
import { authorizeWithGate } from "@/lib/services/workspace-gate";
import { normalizeHexColor } from "@/lib/status-color";
import { notDeleted } from "@/lib/task-visibility";

const STATUS_TYPES = ["OPEN", "ACTIVE", "CLOSED"] as const;
const DASHBOARD_CATEGORIES = [
  "OPEN",
  "WORKING",
  "REVIEW",
  "COMPLETED",
] as const;
export type StatusType = (typeof STATUS_TYPES)[number];
export type DashboardCategory = (typeof DASHBOARD_CATEGORIES)[number];

// The category a status gets when its type changes and the caller names none.
export const DASHBOARD_CATEGORY_BY_TYPE: Record<
  StatusType,
  DashboardCategory
> = {
  OPEN: "OPEN",
  ACTIVE: "WORKING",
  CLOSED: "COMPLETED",
};
export type StatusSeed = {
  name: string;
  color: string;
  type: StatusType;
  dashboardCategory: DashboardCategory;
  orderIndex: number;
};
export type StatusView = StatusSeed & { id: string };

// The one source for the statuses every new list starts with.
export const DEFAULT_STATUSES: readonly StatusSeed[] = [
  {
    name: "Todo",
    color: "#6B7280",
    type: "OPEN",
    dashboardCategory: "OPEN",
    orderIndex: 1000,
  },
  {
    name: "In Progress",
    color: "#3B82F6",
    type: "ACTIVE",
    dashboardCategory: "WORKING",
    orderIndex: 2000,
  },
  {
    name: "Review",
    color: "#F59E0B",
    type: "ACTIVE",
    dashboardCategory: "REVIEW",
    orderIndex: 3000,
  },
  {
    name: "Done",
    color: "#10B981",
    type: "CLOSED",
    dashboardCategory: "COMPLETED",
    orderIndex: 4000,
  },
];

export const DUPLICATE_NAME_CODE = "DUPLICATE_NAME";
export const STATUS_IN_USE_CODE = "STATUS_IN_USE";
export const LAST_CLOSED_STATUS_ERROR =
  "A list must have at least one closed status";
export const STATUS_USED_BY_HIDDEN_TASKS_ERROR =
  "Archived or trashed tasks still use this status. Restore and move them, or delete them permanently, first.";

export const INVALID_STATUS_VALUE_ERROR =
  "The status type or dashboard category is not valid";

export const COPY_SOURCE_NOT_FOUND = "Project to copy statuses from not found";
export const COPY_SOURCE_NO_LIST =
  "That project has no lists to copy statuses from";
export const COPY_SOURCE_NO_CLOSED =
  "That project's first list has no closed status, so its statuses can't be copied";

const LIST_NOT_FOUND = "List not found";
const STATUS_NOT_FOUND = "Status not found";
const FULL_ACCESS_ERROR = "You need Full Access to manage statuses";
const COLOR_ERROR = "Color must be a hex value like #3B82F6";

export type StatusServiceError = {
  error: string;
  code?: typeof DUPLICATE_NAME_CODE | typeof STATUS_IN_USE_CODE;
  // Set with STATUS_IN_USE only.
  taskCount?: number;
};

// New rows for `listId`, one fresh id each, in the same order as `seeds`.
export function statusRowsFor(
  listId: string,
  seeds: readonly StatusSeed[]
): (StatusView & { listId: string })[] {
  return seeds.map((seed) => ({ id: createId(), listId, ...seed }));
}

const statusColumns = {
  id: listStatus.id,
  name: listStatus.name,
  color: listStatus.color,
  type: listStatus.type,
  dashboardCategory: listStatus.dashboardCategory,
  orderIndex: listStatus.orderIndex,
};

type StatusDb = Pick<typeof db, "select">;

// Every status change on a list (create, update, delete) runs in a transaction
// that takes this lock first. The rules are checks against the list's other
// statuses (unique name, next order index, at least one CLOSED status, no
// task still using the status); the lock makes parallel changes on one list
// take turns, so each one checks against the result of the one before it.
// Returns false when the list is gone.
//
// FOR NO KEY UPDATE, not FOR UPDATE: these changes never touch the list row's
// key, and FOR UPDATE would also block the FOR KEY SHARE lock that every task
// or status insert into the list takes for its foreign key, stalling task
// creation for the length of a status change.
async function lockList(tx: StatusDb, listId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: list.id })
    .from(list)
    .where(eq(list.id, listId))
    .for("no key update");
  return !!row;
}

// True when a type and a category, if given, are values of the database enums
// (status_type, dashboard_category). A caller that bypasses the TypeScript
// types would otherwise reach Postgres and get an enum error back.
function validStatusValues(values: {
  type?: unknown;
  dashboardCategory?: unknown;
}): boolean {
  const { type, dashboardCategory } = values;
  return (
    (type === undefined || STATUS_TYPES.some((t) => t === type)) &&
    (dashboardCategory === undefined ||
      DASHBOARD_CATEGORIES.some((c) => c === dashboardCategory))
  );
}

// The status as it is now, read after the list lock is held and bound to the
// authorized list. The type seen by the context lookup (before the lock) can be
// out of date: another request may have changed it while this one waited, and
// the last-CLOSED check must run against the current type. Null when the
// status is gone.
async function currentStatusType(
  tx: StatusDb,
  statusId: string,
  listId: string
): Promise<StatusType | null> {
  const [row] = await tx
    .select({ type: listStatus.type })
    .from(listStatus)
    .where(and(eq(listStatus.id, statusId), eq(listStatus.listId, listId)))
    .limit(1);
  return row?.type ?? null;
}

// Status names must be unique within a list (case-insensitive, trimmed): two
// columns with the same name are indistinguishable on the board. `excludeId`
// lets a rename keep its own name.
async function statusNameTaken(
  database: StatusDb,
  listId: string,
  name: string,
  excludeId?: string
): Promise<boolean> {
  const conditions = [
    eq(listStatus.listId, listId),
    sql`lower(trim(${listStatus.name})) = ${name.trim().toLowerCase()}`,
  ];
  if (excludeId) {
    conditions.push(ne(listStatus.id, excludeId));
  }
  const [existing] = await database
    .select({ id: listStatus.id })
    .from(listStatus)
    .where(and(...conditions))
    .limit(1);
  return !!existing;
}

function duplicateNameError(name: string): StatusServiceError {
  return {
    error: `A group named “${name}” already exists in this list`,
    code: DUPLICATE_NAME_CODE,
  };
}

// True when the list has another CLOSED status besides `exceptStatusId`.
async function hasOtherClosedStatus(
  database: StatusDb,
  listId: string,
  exceptStatusId: string
): Promise<boolean> {
  const [{ remaining }] = await database
    .select({ remaining: count() })
    .from(listStatus)
    .where(
      and(
        eq(listStatus.listId, listId),
        eq(listStatus.type, "CLOSED"),
        ne(listStatus.id, exceptStatusId)
      )
    );
  return remaining > 0;
}

// ─── statusSeedsFromProject ───────────────────────────────────────────────────

// Seeds for a new list taken from the source project's first active list (the
// sidebar order), renumbered 1000, 2000, ... The caller needs View on the
// source (actorCanAccessSpace: same workspace, not archived, visible to them,
// and for an agent also granted).
//
// Precondition: the caller has already gated `workspaceId` for this actor (the
// token's workspace restriction and the GUEST rule for MCP actors, the role
// check for web actors), as createProject does. This function checks only the
// source project against that workspace; it does not check the actor's access
// to the workspace itself.
export async function statusSeedsFromProject(
  actor: Actor,
  workspaceId: string,
  sourceProjectId: string
): Promise<{ ok: true; seeds: StatusSeed[] } | StatusServiceError> {
  if (!(await actorCanAccessSpace(actor, workspaceId, sourceProjectId))) {
    return { error: COPY_SOURCE_NOT_FOUND };
  }

  const [source] = await db
    .select({ id: list.id })
    .from(list)
    .where(and(eq(list.spaceId, sourceProjectId), eq(list.isArchived, false)))
    .orderBy(asc(list.orderIndex), asc(list.createdAt), asc(list.id))
    .limit(1);
  if (!source) {
    return { error: COPY_SOURCE_NO_LIST };
  }

  const rows = await db
    .select({
      name: listStatus.name,
      color: listStatus.color,
      type: listStatus.type,
      dashboardCategory: listStatus.dashboardCategory,
    })
    .from(listStatus)
    .where(eq(listStatus.listId, source.id))
    .orderBy(asc(listStatus.orderIndex), asc(listStatus.id));
  if (!rows.some((row) => row.type === "CLOSED")) {
    return { error: COPY_SOURCE_NO_CLOSED };
  }

  return {
    ok: true,
    seeds: rows.map((row, i) => ({ ...row, orderIndex: (i + 1) * 1000 })),
  };
}

// ─── listStatuses ─────────────────────────────────────────────────────────────

export async function listStatuses(
  actor: Actor,
  listId: string
): Promise<
  | { ok: true; workspaceId: string; listId: string; statuses: StatusView[] }
  | StatusServiceError
> {
  const access = await authorizeWithGate(
    actor,
    await resolveListContext(listId),
    "view"
  );
  if ("denied" in access) {
    return { error: LIST_NOT_FOUND };
  }
  const { ctx } = access;

  const statuses = await db
    .select(statusColumns)
    .from(listStatus)
    .where(eq(listStatus.listId, ctx.listId))
    .orderBy(asc(listStatus.orderIndex), asc(listStatus.id));

  return {
    ok: true,
    workspaceId: ctx.workspaceId,
    listId: ctx.listId,
    statuses,
  };
}

// ─── createStatus ─────────────────────────────────────────────────────────────

export async function createStatus(
  actor: Actor,
  listId: string,
  input: {
    name: string;
    color: string;
    type: StatusType;
    dashboardCategory?: DashboardCategory;
  }
): Promise<
  | { ok: true; workspaceId: string; listId: string; status: StatusView }
  | StatusServiceError
> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const access = await authorizeWithGate(
    actor,
    await resolveListContext(listId),
    "full_access"
  );
  if ("denied" in access) {
    return {
      error: access.denied === "not_found" ? LIST_NOT_FOUND : FULL_ACCESS_ERROR,
    };
  }
  const { ctx } = access;
  // Changes to an archived list, or a list in an archived project, look like a
  // missing list.
  if (ctx.isArchived || ctx.spaceIsArchived) {
    return { error: LIST_NOT_FOUND };
  }
  if (!validStatusValues(input)) {
    return { error: INVALID_STATUS_VALUE_ERROR };
  }

  const name = input.name.trim();
  if (!name) {
    return { error: "Status name is required" };
  }
  const color = normalizeHexColor(input.color);
  if (!color) {
    return { error: COLOR_ERROR };
  }

  const outcome = await db.transaction(
    async (tx): Promise<StatusServiceError | { status: StatusView }> => {
      if (!(await lockList(tx, ctx.listId))) {
        return { error: LIST_NOT_FOUND };
      }
      if (await statusNameTaken(tx, ctx.listId, name)) {
        return duplicateNameError(name);
      }

      const [row] = await tx
        .select({ maxIdx: max(listStatus.orderIndex) })
        .from(listStatus)
        .where(eq(listStatus.listId, ctx.listId));
      const status: StatusView = {
        id: createId(),
        name,
        color,
        type: input.type,
        dashboardCategory: input.dashboardCategory ?? "OPEN",
        orderIndex: (row?.maxIdx ?? 0) + 1000,
      };

      await tx.insert(listStatus).values({ ...status, listId: ctx.listId });
      return { status };
    }
  );
  if ("error" in outcome) {
    return outcome;
  }

  void refreshWorkspace(ctx.workspaceId);
  return {
    ok: true,
    workspaceId: ctx.workspaceId,
    listId: ctx.listId,
    status: outcome.status,
  };
}

// ─── updateStatus ─────────────────────────────────────────────────────────────

export async function updateStatus(
  actor: Actor,
  statusId: string,
  patch: {
    name?: string;
    color?: string;
    type?: StatusType;
    dashboardCategory?: DashboardCategory;
  }
): Promise<
  | { ok: true; workspaceId: string; listId: string; status: StatusView }
  | StatusServiceError
> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const access = await authorizeWithGate(
    actor,
    await resolveStatusContext(statusId),
    "full_access"
  );
  if ("denied" in access) {
    return {
      error:
        access.denied === "not_found" ? STATUS_NOT_FOUND : FULL_ACCESS_ERROR,
    };
  }
  const { ctx } = access;
  if (ctx.isArchived || ctx.spaceIsArchived) {
    return { error: STATUS_NOT_FOUND };
  }
  if (!validStatusValues(patch)) {
    return { error: INVALID_STATUS_VALUE_ERROR };
  }

  const outcome = await db.transaction(
    async (tx): Promise<StatusServiceError | { status: StatusView }> => {
      if (!(await lockList(tx, ctx.listId))) {
        return { error: STATUS_NOT_FOUND };
      }
      const currentType = await currentStatusType(tx, ctx.statusId, ctx.listId);
      if (!currentType) {
        return { error: STATUS_NOT_FOUND };
      }

      const updates: Partial<typeof listStatus.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (patch.name !== undefined) {
        const name = patch.name.trim();
        if (!name) {
          return { error: "Status name is required" };
        }
        if (await statusNameTaken(tx, ctx.listId, name, ctx.statusId)) {
          return duplicateNameError(name);
        }
        updates.name = name;
      }
      if (patch.color !== undefined) {
        const color = normalizeHexColor(patch.color);
        if (!color) {
          return { error: COLOR_ERROR };
        }
        updates.color = color;
      }
      if (patch.type !== undefined) {
        if (
          currentType === "CLOSED" &&
          patch.type !== "CLOSED" &&
          !(await hasOtherClosedStatus(tx, ctx.listId, ctx.statusId))
        ) {
          return { error: LAST_CLOSED_STATUS_ERROR };
        }
        updates.type = patch.type;
        // A new type brings the category it implies, unless the caller named
        // one: otherwise a CLOSED status could keep counting as Todo.
        updates.dashboardCategory =
          patch.dashboardCategory ?? DASHBOARD_CATEGORY_BY_TYPE[patch.type];
      } else if (patch.dashboardCategory !== undefined) {
        updates.dashboardCategory = patch.dashboardCategory;
      }

      const bound = and(
        eq(listStatus.id, ctx.statusId),
        eq(listStatus.listId, ctx.listId)
      );
      await tx.update(listStatus).set(updates).where(bound);

      const [status] = await tx
        .select(statusColumns)
        .from(listStatus)
        .where(bound)
        .limit(1);
      if (!status) {
        return { error: STATUS_NOT_FOUND };
      }
      return { status };
    }
  );
  if ("error" in outcome) {
    return outcome;
  }

  void refreshWorkspace(ctx.workspaceId);
  return {
    ok: true,
    workspaceId: ctx.workspaceId,
    listId: ctx.listId,
    status: outcome.status,
  };
}

// ─── deleteStatus ─────────────────────────────────────────────────────────────

export async function deleteStatus(
  actor: Actor,
  statusId: string
): Promise<
  | { ok: true; workspaceId: string; listId: string; statusId: string }
  | StatusServiceError
> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const access = await authorizeWithGate(
    actor,
    await resolveStatusContext(statusId),
    "full_access"
  );
  if ("denied" in access) {
    return {
      error:
        access.denied === "not_found" ? STATUS_NOT_FOUND : FULL_ACCESS_ERROR,
    };
  }
  const { ctx } = access;
  if (ctx.isArchived || ctx.spaceIsArchived) {
    return { error: STATUS_NOT_FOUND };
  }

  const outcome = await db.transaction(
    async (tx): Promise<StatusServiceError | null> => {
      if (!(await lockList(tx, ctx.listId))) {
        return { error: STATUS_NOT_FOUND };
      }
      const currentType = await currentStatusType(tx, ctx.statusId, ctx.listId);
      if (!currentType) {
        return { error: STATUS_NOT_FOUND };
      }

      const [{ n: activeCount }] = await tx
        .select({ n: count() })
        .from(task)
        .where(
          and(
            eq(task.statusId, ctx.statusId),
            eq(task.isArchived, false),
            notDeleted()
          )
        );
      if (activeCount > 0) {
        return {
          error: `Reassign or delete the ${activeCount} task(s) using this status first`,
          code: STATUS_IN_USE_CODE,
          taskCount: activeCount,
        };
      }

      // task.status_id references list_status with ON DELETE NO ACTION, so
      // archived and trashed tasks block the delete as well.
      const [{ n: hiddenCount }] = await tx
        .select({ n: count() })
        .from(task)
        .where(
          and(
            eq(task.statusId, ctx.statusId),
            or(eq(task.isArchived, true), isNotNull(task.deletedAt))
          )
        );
      if (hiddenCount > 0) {
        return { error: STATUS_USED_BY_HIDDEN_TASKS_ERROR };
      }

      if (
        currentType === "CLOSED" &&
        !(await hasOtherClosedStatus(tx, ctx.listId, ctx.statusId))
      ) {
        return { error: LAST_CLOSED_STATUS_ERROR };
      }

      await tx
        .delete(listStatus)
        .where(
          and(
            eq(listStatus.id, ctx.statusId),
            eq(listStatus.listId, ctx.listId)
          )
        );
      return null;
    }
  );
  if (outcome) {
    return outcome;
  }

  void refreshWorkspace(ctx.workspaceId);
  return {
    ok: true,
    workspaceId: ctx.workspaceId,
    listId: ctx.listId,
    statusId: ctx.statusId,
  };
}
