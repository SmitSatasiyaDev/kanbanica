import { createId } from "@paralleldrive/cuid2";
import { and, asc, count, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import { list, listStatus, space, task } from "@/db/schema";
import { db } from "@/lib/db";
import { firstListOrder } from "@/lib/list-order";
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
import type {
  DashboardCategory,
  StatusRole,
  StatusSeed,
  StatusType,
} from "@/lib/status-templates";
import {
  DASHBOARD_CATEGORIES,
  DASHBOARD_CATEGORY_BY_TYPE,
  ROLE_STATUS_TYPE,
  ROLE_TYPE_ERRORS,
  roleFitsType,
  STATUS_ROLES,
  STATUS_TYPES,
} from "@/lib/status-templates";
import { notDeleted } from "@/lib/task-visibility";

// The type and category constants, the seeds and the templates live in the pure
// module lib/status-templates.ts (client code needs them too). They are
// re-exported here, so server code keeps its imports.
export type {
  DashboardCategory,
  StatusSeed,
  StatusType,
} from "@/lib/status-templates";
export {
  DASHBOARD_CATEGORIES,
  DASHBOARD_CATEGORY_BY_TYPE,
  DEFAULT_STATUSES,
  STATUS_TYPES,
} from "@/lib/status-templates";

export type StatusView = StatusSeed & { id: string };

export const DUPLICATE_NAME_CODE = "DUPLICATE_NAME";
export const STATUS_IN_USE_CODE = "STATUS_IN_USE";
export const LAST_CLOSED_STATUS_ERROR =
  "A list must have at least one closed status";
export const STATUS_USED_BY_HIDDEN_TASKS_ERROR =
  "Archived or trashed tasks still use this status. Restore and move them, or delete them permanently, first.";

export const INVALID_STATUS_VALUE_ERROR =
  "The status type, dashboard category or role is not valid.";
export const STATUS_ORDER_MISMATCH_ERROR =
  "The status ids must list every status of this list exactly once.";
export const REORDER_FORBIDDEN_ERROR =
  "You need Full Access to reorder statuses";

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
  role: listStatus.role,
};

type StatusDb = Pick<typeof db, "select">;

// Every status change on a list (create, update, delete) runs in a transaction
// that takes this lock first. The rules are checks against the list's other
// statuses (unique name, next order index, at least one CLOSED status, no
// task still using the status); the lock makes parallel changes on one list
// take turns, so each one checks against the result of the one before it.
// Returns null when the list is gone, and otherwise whether the list or its
// project is archived. The context lookup that ran before the lock may be
// stale by now, so each change refuses on this answer: a list archived while
// the call waited gets no further change.
//
// FOR NO KEY UPDATE, not FOR UPDATE: these changes never touch the list row's
// key, and FOR UPDATE would also block the FOR KEY SHARE lock that every task
// or status insert into the list takes for its foreign key, stalling task
// creation for the length of a status change.
async function lockList(
  tx: StatusDb,
  listId: string
): Promise<{ archived: boolean } | null> {
  // The lock is on the list row only (of: list); the project row is read, not
  // locked.
  const [row] = await tx
    .select({
      id: list.id,
      isArchived: list.isArchived,
      spaceIsArchived: space.isArchived,
    })
    .from(list)
    .innerJoin(space, eq(space.id, list.spaceId))
    .where(eq(list.id, listId))
    .for("no key update", { of: list });
  return row ? { archived: row.isArchived || row.spaceIsArchived } : null;
}

// True when a type, a category and a role, if given, are values of the database
// enums (status_type, dashboard_category) and of STATUS_ROLES (a role may also
// be null, which clears it). A caller that bypasses the TypeScript types would
// otherwise reach Postgres and get a constraint error back.
function validStatusValues(values: {
  type?: unknown;
  dashboardCategory?: unknown;
  role?: unknown;
}): boolean {
  const { type, dashboardCategory, role } = values;
  return (
    (type === undefined || STATUS_TYPES.some((t) => t === type)) &&
    (dashboardCategory === undefined ||
      DASHBOARD_CATEGORIES.some((c) => c === dashboardCategory)) &&
    (role === undefined ||
      role === null ||
      STATUS_ROLES.some((r) => r === role))
  );
}

// The status as it is now, read after the list lock is held and bound to the
// authorized list. The type seen by the context lookup (before the lock) can be
// out of date: another request may have changed it while this one waited, and
// the last-CLOSED check must run against the current type. The role is read
// with it, so a type change clears a role that no longer fits the new type. A
// row without a `role` key counts as no role. Null when the status is gone.
async function currentStatusState(
  tx: StatusDb,
  statusId: string,
  listId: string
): Promise<{ type: StatusType; role: StatusRole | null } | null> {
  const [row] = await tx
    .select({ type: listStatus.type, role: listStatus.role })
    .from(listStatus)
    .where(and(eq(listStatus.id, statusId), eq(listStatus.listId, listId)))
    .limit(1);
  return row ? { type: row.type, role: row.role ?? null } : null;
}

// Like currentStatusState, for a change that does not touch the role (a
// delete): the type alone. Null when the status is gone.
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

// ─── Board order ──────────────────────────────────────────────────────────────

// Board order is `orderIndex`, then id. A reorder renumbers 1000, 2000, ...

// The list's statuses in board order, read on the lock-holding transaction.
async function statusesInBoardOrder(tx: StatusDb, listId: string) {
  return tx
    .select(statusColumns)
    .from(listStatus)
    .where(eq(listStatus.listId, listId))
    .orderBy(asc(listStatus.orderIndex), asc(listStatus.id));
}

// `position` is a 0-based index in board order. It is clamped to 0...length,
// and a value that is not a number puts the status last.
function clampPosition(position: number, length: number): number {
  if (!Number.isFinite(position)) {
    return length;
  }
  return Math.min(Math.max(Math.floor(position), 0), length);
}

// Where a new status of `type` goes when the caller names no position: board
// order is OPEN statuses, then ACTIVE ones, then CLOSED ones. An OPEN status
// goes right after the last OPEN, an ACTIVE one right after the last ACTIVE (or
// after the last OPEN when there is none), and a CLOSED one at the end.
// `others` is the list's statuses in board order, without the status itself.
function defaultPosition(
  others: readonly { type: StatusType }[],
  type: StatusType
): number {
  const after = (t: StatusType) => {
    for (let i = others.length - 1; i >= 0; i -= 1) {
      if (others[i].type === t) {
        return i + 1;
      }
    }
    return 0;
  };
  if (type === "CLOSED") {
    return others.length;
  }
  if (type === "OPEN") {
    return after("OPEN");
  }
  return others.some((s) => s.type === "ACTIVE")
    ? after("ACTIVE")
    : after("OPEN");
}

// `ids` with `id` inserted at `position`; `ids` does not hold `id` yet.
function placeId(ids: string[], id: string, position: number): string[] {
  const at = clampPosition(position, ids.length);
  return [...ids.slice(0, at), id, ...ids.slice(at)];
}

// Gives the listed statuses the indexes 1000, 2000, ... in the given order and
// writes only the rows whose index changes. Every write is bound to the list.
async function renumber(
  tx: StatusDb & Pick<typeof db, "update">,
  listId: string,
  orderedIds: string[],
  current: Map<string, number>
): Promise<void> {
  const now = new Date();
  await Promise.all(
    orderedIds.flatMap((id, i) =>
      current.get(id) === (i + 1) * 1000
        ? []
        : [
            tx
              .update(listStatus)
              .set({ orderIndex: (i + 1) * 1000, updatedAt: now })
              .where(and(eq(listStatus.id, id), eq(listStatus.listId, listId))),
          ]
    )
  );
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
    .orderBy(...firstListOrder())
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
      role: listStatus.role,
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
    // What the status means. It must fit `type` (roleFitsType).
    role?: StatusRole | null;
    // 0-based index in board order. Without it the status goes last.
    position?: number;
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
  const role = input.role ?? null;
  if (role && !roleFitsType(role, input.type)) {
    return { error: ROLE_TYPE_ERRORS[ROLE_STATUS_TYPE[role]] };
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
      const locked = await lockList(tx, ctx.listId);
      if (!locked || locked.archived) {
        return { error: LIST_NOT_FOUND };
      }
      if (await statusNameTaken(tx, ctx.listId, name)) {
        return duplicateNameError(name);
      }

      const status: StatusView = {
        id: createId(),
        name,
        color,
        type: input.type,
        dashboardCategory: input.dashboardCategory ?? "OPEN",
        orderIndex: 0,
        role,
      };

      // The status goes at the position given, or else at the end of its type
      // group. The list is renumbered around it, so the new index is the one
      // its place in board order implies.
      const siblings = await statusesInBoardOrder(tx, ctx.listId);
      const ordered = placeId(
        siblings.map((s) => s.id),
        status.id,
        input.position ?? defaultPosition(siblings, input.type)
      );
      status.orderIndex = (ordered.indexOf(status.id) + 1) * 1000;
      await tx.insert(listStatus).values({ ...status, listId: ctx.listId });
      await renumber(
        tx,
        ctx.listId,
        ordered,
        new Map([
          ...siblings.map((s) => [s.id, s.orderIndex] as const),
          [status.id, status.orderIndex] as const,
        ])
      );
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
    // A role must fit the type the status ends up with. null clears it. Left
    // out, the current role stays, unless a type change makes it not fit: it is
    // then cleared and the result says so (`roleCleared`).
    role?: StatusRole | null;
    // 0-based index in board order to move the status to.
    position?: number;
  }
): Promise<
  | {
      ok: true;
      workspaceId: string;
      listId: string;
      status: StatusView;
      roleCleared: boolean;
    }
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
    async (
      tx
    ): Promise<
      StatusServiceError | { status: StatusView; roleCleared: boolean }
    > => {
      const locked = await lockList(tx, ctx.listId);
      if (!locked || locked.archived) {
        return { error: STATUS_NOT_FOUND };
      }
      const current = await currentStatusState(tx, ctx.statusId, ctx.listId);
      if (!current) {
        return { error: STATUS_NOT_FOUND };
      }
      const currentType = current.type;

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
      // The type counts as changed against the one read under the lock, not
      // the one the caller last saw.
      const typeChanged =
        patch.type !== undefined && patch.type !== currentType;
      if (patch.type !== undefined) {
        if (
          currentType === "CLOSED" &&
          patch.type !== "CLOSED" &&
          !(await hasOtherClosedStatus(tx, ctx.listId, ctx.statusId))
        ) {
          return { error: LAST_CLOSED_STATUS_ERROR };
        }
        updates.type = patch.type;
      }
      if (patch.dashboardCategory !== undefined) {
        updates.dashboardCategory = patch.dashboardCategory;
      } else if (typeChanged && patch.type !== undefined) {
        // A new type brings the category it implies, unless the caller named
        // one: otherwise a CLOSED status could keep counting as Todo. A type
        // sent unchanged leaves the category alone, so a REVIEW status of
        // type ACTIVE stays REVIEW.
        updates.dashboardCategory = DASHBOARD_CATEGORY_BY_TYPE[patch.type];
      }

      // The role is checked against the type the status ends up with, read
      // under the lock, so a change of type never leaves a role the database
      // CHECK would refuse. A named role that does not fit is an error. A role
      // the caller did not touch is cleared when the new type no longer fits it.
      const resultingType = patch.type ?? currentType;
      let roleCleared = false;
      if (patch.role !== undefined) {
        if (patch.role && !roleFitsType(patch.role, resultingType)) {
          return { error: ROLE_TYPE_ERRORS[ROLE_STATUS_TYPE[patch.role]] };
        }
        updates.role = patch.role;
      } else if (current.role && !roleFitsType(current.role, resultingType)) {
        updates.role = null;
        roleCleared = true;
      }

      const bound = and(
        eq(listStatus.id, ctx.statusId),
        eq(listStatus.listId, ctx.listId)
      );
      await tx.update(listStatus).set(updates).where(bound);

      // A named position moves the status there. A type change without one
      // moves it to the end of its new type group, as a new status goes.
      if (patch.position !== undefined || typeChanged) {
        // Take the status out of board order, put it back and renumber the
        // rows whose index changes.
        const siblings = await statusesInBoardOrder(tx, ctx.listId);
        const others = siblings.filter((s) => s.id !== ctx.statusId);
        const ordered = placeId(
          others.map((s) => s.id),
          ctx.statusId,
          patch.position ?? defaultPosition(others, patch.type ?? currentType)
        );
        await renumber(
          tx,
          ctx.listId,
          ordered,
          new Map(siblings.map((s) => [s.id, s.orderIndex]))
        );
      }

      const [status] = await tx
        .select(statusColumns)
        .from(listStatus)
        .where(bound)
        .limit(1);
      if (!status) {
        return { error: STATUS_NOT_FOUND };
      }
      return { status, roleCleared };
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
    roleCleared: outcome.roleCleared,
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
      const locked = await lockList(tx, ctx.listId);
      if (!locked || locked.archived) {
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

// ─── reorderStatuses ──────────────────────────────────────────────────────────

// Sets the board order of a list's statuses. `statusIds` must be exactly the
// list's current statuses, each once: a missing, extra, foreign or repeated id
// is refused and nothing is written. The statuses are renumbered 1000, 2000,
// ... in the given order, under the same list-row lock as every other status
// change, and the new order is returned.
export async function reorderStatuses(
  actor: Actor,
  input: { listId: string; statusIds: string[] }
): Promise<
  | { ok: true; workspaceId: string; listId: string; statuses: StatusView[] }
  | StatusServiceError
> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const access = await authorizeWithGate(
    actor,
    await resolveListContext(input.listId),
    "full_access"
  );
  if ("denied" in access) {
    return {
      error:
        access.denied === "not_found"
          ? LIST_NOT_FOUND
          : REORDER_FORBIDDEN_ERROR,
    };
  }
  const { ctx } = access;
  if (ctx.isArchived || ctx.spaceIsArchived) {
    return { error: LIST_NOT_FOUND };
  }

  const outcome = await db.transaction(
    async (tx): Promise<StatusServiceError | { statuses: StatusView[] }> => {
      const locked = await lockList(tx, ctx.listId);
      if (!locked || locked.archived) {
        return { error: LIST_NOT_FOUND };
      }
      const current = await statusesInBoardOrder(tx, ctx.listId);
      const byId = new Map(current.map((s) => [s.id, s]));
      const given = new Set(input.statusIds);
      if (
        given.size !== input.statusIds.length ||
        given.size !== byId.size ||
        input.statusIds.some((id) => !byId.has(id))
      ) {
        return { error: STATUS_ORDER_MISMATCH_ERROR };
      }

      await renumber(
        tx,
        ctx.listId,
        input.statusIds,
        new Map(current.map((s) => [s.id, s.orderIndex]))
      );
      return {
        statuses: input.statusIds.flatMap((id, i) => {
          const status = byId.get(id);
          return status ? [{ ...status, orderIndex: (i + 1) * 1000 }] : [];
        }),
      };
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
    statuses: outcome.statuses,
  };
}
