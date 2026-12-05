import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { list, listStatus, space, task } from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { db } from "@/lib/db";
import type { EpicMember, EpicProgress, EpicRef } from "@/lib/epics";
import {
  EPIC_MEMBERS_CAP,
  EPIC_SEARCH_DEFAULT_LIMIT,
  EPIC_SEARCH_MAX_LIMIT,
} from "@/lib/epics";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";
import { READ_ONLY_ERROR, withActorSource } from "@/lib/services/actor";
import {
  actorAccessibleSpaceIds,
  actorRequireEditAccess,
  actorRequireViewAccess,
} from "@/lib/services/actor-access";
import type { TaskContext } from "@/lib/services/task-context";
import {
  effectiveTaskSpaceId,
  resolveTaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import type { TaskServiceError } from "@/lib/services/task-service";
import { actorCanUseWorkspace } from "@/lib/services/workspace-gate";
import type { TaskType } from "@/lib/task-types";
import { notDeleted } from "@/lib/task-visibility";

export type { EpicMember, EpicProgress, EpicRef } from "@/lib/epics";

export const EPIC_NOT_FOUND_ERROR = "Epic not found";
export const EPIC_NOT_EPIC_ERROR =
  "That task is not an epic. Set its type to epic first.";
export const EPIC_SUBTASK_MEMBER_ERROR =
  "A subtask can't belong to an epic. Put its parent task in the epic.";
export const EPIC_IN_EPIC_ERROR = "An epic can't belong to an epic.";
export const EPIC_ARCHIVED_ERROR = "That epic is archived. Unarchive it first.";
export const EPIC_HAS_TASKS_ERROR =
  "Remove its tasks from the epic first, or keep the type epic.";

// ─── Readers ──────────────────────────────────────────────────────────────────
//
// A card's `epic_id` only counts while the epic it points at is a live (not in
// the Trash) top-level task of type `epic` in a project the viewer can open.
// Anything else reads as "no epic". Projects are always the list's project
// (effectiveTaskSpaceId), never `task.spaceId` alone: that column can be null
// or stale for a task moved to another project.

const epicRow = alias(task, "epic_row");
const epicList = alias(list, "epic_list");

// True when the epic row behind `task.epic_id` is live and in one of these
// projects. The same rules as loadEpicSummaries, as a correlated EXISTS for
// queries over member cards. `epicId` is the SQL for the id to test; it
// defaults to the member card's `epic_id` and is a text expression elsewhere
// (the epic ids an activity row's meta holds).
export function epicIsVisibleSql(
  accessibleSpaceIds: readonly string[],
  epicId: SQL = sql`${task.epicId}`
): SQL {
  if (accessibleSpaceIds.length === 0) {
    return sql`false`;
  }
  return sql`exists (
    select 1 from "task" "epic_row"
    left join "list" "epic_list" on ${epicList.id} = ${epicRow.listId}
    where ${epicRow.id} = ${epicId}
      and ${epicRow.type} = 'epic'
      and ${epicRow.deletedAt} is null
      and ${epicRow.parentTaskId} is null
      and coalesce(${epicList.spaceId}, ${epicRow.spaceId}) in (${sql.join(
        accessibleSpaceIds.map((id) => sql`${id}`),
        sql`, `
      )})
  )`;
}

// The epic ids to compare against a member's `epic_id` for the "No epic"
// filter: no pointer, or a pointer that reads as no epic.
export function noEpicSql(accessibleSpaceIds: readonly string[]): SQL {
  return sql`(${task.epicId} is null or not ${epicIsVisibleSql(accessibleSpaceIds)})`;
}

// Number and title of each epic the viewer may see. Ids that are missing,
// trashed, not epics or in other projects are left out. No query for an empty
// list. `joinableOnly` also leaves archived epics out (what a new member may
// join; existing members of an archived epic stay valid).
export async function loadEpicSummaries(
  epicIds: string[],
  accessibleSpaceIds: readonly string[],
  options?: { joinableOnly?: boolean }
): Promise<Map<string, EpicRef>> {
  const ids = [...new Set(epicIds)];
  if (ids.length === 0 || accessibleSpaceIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({ id: task.id, seqNumber: task.seqNumber, title: task.title })
    .from(task)
    .leftJoin(list, eq(list.id, task.listId))
    .where(
      and(
        inArray(task.id, ids),
        eq(task.type, "epic"),
        isNull(task.parentTaskId),
        notDeleted(),
        inArray(effectiveTaskSpaceId, [...accessibleSpaceIds]),
        options?.joinableOnly ? eq(task.isArchived, false) : undefined
      )
    );
  return new Map(rows.map((row) => [row.id, row]));
}

type ActivityRow = { eventType: string; meta: unknown };

// Stands in for the id of an epic the viewer can't open (see redactEpicActivity).
const HIDDEN_EPIC_ID = "hidden";

// An `epic_changed` row stores the epic's number and title when it is written.
// Readers drop them again, and replace the epic id with "hidden", for an epic
// the viewer cannot see now (a private project, a trashed epic, or one that
// moved to a private project), so the feed reads "added this to an epic". One lookup for the whole page, none when no
// row is an epic change. `accessible` is the viewer's project ids, or a
// function that reads them only when needed. Returns copies; the rows that
// came in are not changed.
export async function redactEpicActivity<T extends ActivityRow>(
  rows: T[],
  accessible: readonly string[] | (() => Promise<readonly string[]>)
): Promise<T[]> {
  const metaOf = (row: T) => row.meta as Record<string, unknown> | null;
  const changes = rows.filter(
    (row) => row.eventType === "epic_changed" && metaOf(row)
  );
  if (changes.length === 0) {
    return rows;
  }
  const ids = changes.flatMap((row) =>
    [metaOf(row)?.from, metaOf(row)?.to].filter(
      (id): id is string => typeof id === "string"
    )
  );
  const visible = await loadEpicSummaries(
    ids,
    typeof accessible === "function" ? await accessible() : accessible
  );
  return rows.map((row) => {
    const meta = metaOf(row);
    if (row.eventType !== "epic_changed" || !meta) {
      return row;
    }
    const redacted = { ...meta };
    for (const side of ["from", "to"] as const) {
      const id = meta[side];
      if (typeof id !== "string" || !visible.has(id)) {
        delete redacted[`${side}_title`];
        delete redacted[`${side}_number`];
        // The id of an epic the viewer can't open goes too. The placeholder
        // stays truthy: the feed text only tests whether a side is set.
        if (typeof id === "string") {
          redacted[side] = HIDDEN_EPIC_ID;
        }
      }
    }
    return { ...row, meta: redacted };
  });
}

type EpicRead = {
  id: string;
  seqNumber: number;
  title: string;
  type: TaskType;
  parentTaskId: string | null;
  isArchived: boolean;
  workspaceId: string;
};

// The epic row for an id the actor may open, or null. The location comes from
// the row itself (resolveTaskContext applies token and agent-grant rules), then
// the actor needs View on that project.
async function readEpic(
  actor: Actor,
  epicId: string
): Promise<EpicRead | null> {
  const ctx = await resolveTaskContext(epicId, actor);
  if (!ctx) {
    return null;
  }
  if (await actorRequireViewAccess(actor, ctx.workspaceId, ctx.spaceId)) {
    return null;
  }
  const [row] = await db
    .select({
      id: task.id,
      seqNumber: task.seqNumber,
      title: task.title,
      type: task.type,
      parentTaskId: task.parentTaskId,
      isArchived: task.isArchived,
    })
    .from(task)
    .where(and(eq(task.id, epicId), notDeleted()))
    .limit(1);
  return row ? { ...row, workspaceId: ctx.workspaceId } : null;
}

// The epic a card points at, as its viewer may see it. Null when it is gone,
// trashed, not an epic or in a project the actor cannot open.
export async function loadTaskEpic(
  actor: Actor,
  epicId: string,
  options?: { joinableOnly?: boolean }
): Promise<EpicRef | null> {
  const found = await readEpic(actor, epicId);
  if (found?.type !== "epic" || found.parentTaskId) {
    return null;
  }
  if (options?.joinableOnly && found.isArchived) {
    return null;
  }
  return { id: found.id, seqNumber: found.seqNumber, title: found.title };
}

// Progress and the member list of one epic. Members are live, non-archived
// cards in projects the viewer can open; the rest are only counted in
// `hiddenCount`. The list is capped (EPIC_MEMBERS_CAP), open before active
// before closed, then by number; `totalMembers` is the full visible count.
// `ownSpaceId` is the epic's own project, which already passed the View check
// (so its members stay visible when that project is archived).
export async function loadEpicProgress(
  actor: Actor,
  epicTaskId: string,
  workspaceId: string,
  ownSpaceId?: string
): Promise<{
  progress: EpicProgress;
  members: EpicMember[];
  totalMembers: number;
}> {
  const accessible = new Set(await actorAccessibleSpaceIds(actor, workspaceId));
  if (ownSpaceId) {
    accessible.add(ownSpaceId);
  }
  const visibleIds = [...accessible];
  const visible: SQL =
    visibleIds.length > 0
      ? inArray(effectiveTaskSpaceId, visibleIds)
      : sql`false`;
  const live = and(
    eq(task.epicId, epicTaskId),
    eq(task.workspaceId, workspaceId),
    notDeleted(),
    eq(task.isArchived, false)
  );

  const [counts] = await db
    .select({
      visible: sql<number>`(count(*) filter (where ${visible}))::int`,
      closed: sql<number>`(count(*) filter (where ${visible} and ${listStatus.type} = 'CLOSED'))::int`,
      everyone: sql<number>`count(*)::int`,
    })
    .from(task)
    .leftJoin(list, eq(list.id, task.listId))
    .leftJoin(listStatus, eq(listStatus.id, task.statusId))
    .where(live);
  const total = counts?.visible ?? 0;
  const progress: EpicProgress = {
    total,
    closed: counts?.closed ?? 0,
    hiddenCount: (counts?.everyone ?? 0) - total,
  };
  if (total === 0) {
    return { progress, members: [], totalMembers: 0 };
  }

  const rows = await db
    .select({
      id: task.id,
      seqNumber: task.seqNumber,
      title: task.title,
      statusName: listStatus.name,
      statusColor: listStatus.color,
      statusType: listStatus.type,
      projectId: sql<string>`${effectiveTaskSpaceId}`,
      projectName: space.name,
    })
    .from(task)
    .leftJoin(list, eq(list.id, task.listId))
    .leftJoin(listStatus, eq(listStatus.id, task.statusId))
    // The project's name rides along only for members already limited to
    // projects the viewer can open.
    .leftJoin(space, eq(space.id, effectiveTaskSpaceId))
    .where(and(live, visible))
    .orderBy(
      asc(
        sql`case ${listStatus.type} when 'ACTIVE' then 1 when 'CLOSED' then 2 else 0 end`
      ),
      asc(task.seqNumber)
    )
    .limit(EPIC_MEMBERS_CAP);
  const members: EpicMember[] = rows.map((row) => ({
    id: row.id,
    seqNumber: row.seqNumber,
    title: row.title,
    status:
      row.statusName && row.statusColor && row.statusType
        ? {
            name: row.statusName,
            color: row.statusColor,
            type: row.statusType,
          }
        : null,
    projectId: row.projectId,
    projectName: row.projectName ?? "",
  }));
  return { progress, members, totalMembers: total };
}

// `%` and `_` in the search text are literal characters, not wildcards.
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/gu, (ch) => `\\${ch}`);
}

// Live, non-archived epics of a workspace the actor can open, newest update
// first, matched by title or by number (`#12` or `12`). An empty query lists
// the most recent ones.
export async function searchEpics(
  actor: Actor,
  workspaceId: string,
  query: string,
  limit?: number
): Promise<EpicRef[]> {
  if (!(await actorCanUseWorkspace(actor, workspaceId))) {
    return [];
  }
  const accessible = await actorAccessibleSpaceIds(actor, workspaceId);
  if (accessible.length === 0) {
    return [];
  }
  const max = Math.min(
    Math.max(Math.floor(limit ?? EPIC_SEARCH_DEFAULT_LIMIT), 1),
    EPIC_SEARCH_MAX_LIMIT
  );
  const text = query.trim().replace(/^#/u, "");
  const conditions: (SQL | undefined)[] = [
    eq(task.workspaceId, workspaceId),
    eq(task.type, "epic"),
    isNull(task.parentTaskId),
    eq(task.isArchived, false),
    notDeleted(),
    inArray(effectiveTaskSpaceId, accessible),
  ];
  if (text) {
    conditions.push(
      /^\d{1,9}$/u.test(text)
        ? or(
            ilike(task.title, `%${escapeLike(text)}%`),
            eq(task.seqNumber, Number(text))
          )
        : ilike(task.title, `%${escapeLike(text)}%`)
    );
  }
  return await db
    .select({ id: task.id, seqNumber: task.seqNumber, title: task.title })
    .from(task)
    .leftJoin(list, eq(list.id, task.listId))
    .where(and(...conditions))
    .orderBy(desc(task.updatedAt), desc(task.id))
    .limit(max);
}

// ─── Membership checks and writes ─────────────────────────────────────────────

// Resolves the epic a card is meant to join. Every refusal about visibility
// reads "Epic not found", so ids cannot be probed.
async function resolveEpicTarget(
  actor: Actor,
  workspaceId: string,
  epicId: string
): Promise<{ ok: true; epic: EpicRef } | TaskServiceError> {
  const found = await readEpic(actor, epicId);
  if (!found || found.workspaceId !== workspaceId || found.parentTaskId) {
    return { error: EPIC_NOT_FOUND_ERROR };
  }
  if (found.type !== "epic") {
    return { error: EPIC_NOT_EPIC_ERROR };
  }
  if (found.isArchived) {
    return { error: EPIC_ARCHIVED_ERROR };
  }
  return {
    ok: true,
    epic: { id: found.id, seqNumber: found.seqNumber, title: found.title },
  };
}

// Checks the epic a new card is meant to join. Called by createTask only, after
// the other create checks and before anything is written. A create without an
// epic passes with no query.
export async function checkEpicForCreate(
  actor: Actor,
  input: {
    workspaceId: string;
    epicId: string | null;
    isSubtask: boolean;
    type: TaskType;
  }
): Promise<{ ok: true } | { error: string }> {
  if (input.epicId === null) {
    return { ok: true };
  }
  if (input.isSubtask) {
    return { error: EPIC_SUBTASK_MEMBER_ERROR };
  }
  if (input.type === "epic") {
    return { error: EPIC_IN_EPIC_ERROR };
  }
  const target = await resolveEpicTarget(
    actor,
    input.workspaceId,
    input.epicId
  );
  return "error" in target ? target : { ok: true };
}

// What a membership change will do, worked out before anything is written.
export type EpicChangePlan = {
  from: string | null;
  to: string | null;
  // Number and title as the actor may see them, for the activity row.
  fromRef: EpicRef | null;
  toRef: EpicRef | null;
  changed: boolean;
};

type EpicMemberRow = {
  type: TaskType;
  parentTaskId: string | null;
  epicId: string | null;
};

// Validates putting a card into an epic (or taking it out with `null`). Reads
// only, so a refusal writes nothing. `member` is the card's row when the caller
// already has it (with the type it will have after the same update).
// Needs Edit on the card's project and View on the epic's.
export async function checkEpicChange(
  actor: Actor,
  ctx: TaskContext,
  epicId: string | null,
  member?: EpicMemberRow
): Promise<{ ok: true; plan: EpicChangePlan } | TaskServiceError> {
  const editError = await actorRequireEditAccess(
    actor,
    ctx.workspaceId,
    ctx.spaceId
  );
  if (editError) {
    return editError;
  }
  let row = member;
  if (!row) {
    [row] = await db
      .select({
        type: task.type,
        parentTaskId: task.parentTaskId,
        epicId: task.epicId,
      })
      .from(task)
      .where(and(eq(task.id, ctx.taskId), notDeleted()))
      .limit(1);
    if (!row) {
      return { error: "Task not found" };
    }
  }
  const from = row.epicId;
  if (epicId === from) {
    return {
      ok: true,
      plan: { from, to: epicId, fromRef: null, toRef: null, changed: false },
    };
  }

  let toRef: EpicRef | null = null;
  if (epicId !== null) {
    if (row.parentTaskId) {
      return { error: EPIC_SUBTASK_MEMBER_ERROR };
    }
    if (row.type === "epic") {
      return { error: EPIC_IN_EPIC_ERROR };
    }
    const target = await resolveEpicTarget(actor, ctx.workspaceId, epicId);
    if ("error" in target) {
      return target;
    }
    toRef = target.epic;
  }
  const fromRef = from ? await loadTaskEpic(actor, from) : null;
  return {
    ok: true,
    plan: { from, to: epicId, fromRef, toRef, changed: true },
  };
}

// Writes a checked change: the column, the activity row and a refresh of each
// epic involved (the card's own refresh belongs to the caller, so nothing is
// refreshed twice). Call it last, after every other write of the update.
export async function writeEpicChange(
  actor: Actor,
  ctx: TaskContext,
  plan: EpicChangePlan
): Promise<void> {
  if (!plan.changed) {
    return;
  }
  await db
    .update(task)
    .set({ epicId: plan.to, updatedAt: new Date() })
    .where(eq(task.id, ctx.taskId));
  await writeActivityLog(
    ctx.taskId,
    actor.userId,
    "epic_changed",
    withActorSource(actor, {
      from: plan.from,
      to: plan.to,
      from_title: plan.fromRef?.title ?? null,
      from_number: plan.fromRef?.seqNumber ?? null,
      to_title: plan.toRef?.title ?? null,
      to_number: plan.toRef?.seqNumber ?? null,
    })
  );
  for (const epicId of new Set([plan.from, plan.to])) {
    if (epicId) {
      void refreshWorkspace(ctx.workspaceId, undefined, { taskId: epicId });
    }
  }
}

// Check, write and refresh the card too. For callers that change nothing else.
export async function applyEpicChange(
  actor: Actor,
  ctx: TaskContext,
  epicId: string | null
): Promise<{ ok: true; changed: boolean } | TaskServiceError> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const checked = await checkEpicChange(actor, ctx, epicId);
  if ("error" in checked) {
    return checked;
  }
  await writeEpicChange(actor, ctx, checked.plan);
  if (checked.plan.changed) {
    void refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), {
      taskId: ctx.taskId,
    });
  }
  return { ok: true, changed: checked.plan.changed };
}

// ─── Retyping an epic ─────────────────────────────────────────────────────────

// True when any live (not trashed, archived or not) card still points at this
// epic. An epic with live members keeps its type.
export async function hasLiveEpicMembers(epicTaskId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: task.id })
    .from(task)
    .where(and(eq(task.epicId, epicTaskId), notDeleted()))
    .limit(1);
  return !!row;
}

// True when a card's `epic_id` points at nothing live: the epic is trashed,
// gone or no longer an epic. Readers show such a card as having no epic, so a
// type change treats it the same way. An epic the viewer merely cannot see is
// not stale: the card really is in it.
export async function isStaleEpicPointer(epicId: string): Promise<boolean> {
  const [row] = await db
    .select({ type: task.type })
    .from(task)
    .where(and(eq(task.id, epicId), notDeleted()))
    .limit(1);
  return row?.type !== "epic";
}

// An epic that stops being one lets go of the trashed cards still pointing at
// it, so a later restore does not bring back a stale pointer.
export async function clearTrashedEpicMembers(
  epicTaskId: string
): Promise<void> {
  await db
    .update(task)
    .set({ epicId: null })
    .where(and(eq(task.epicId, epicTaskId), isNotNull(task.deletedAt)));
}
