import { createId } from "@paralleldrive/cuid2";
import { and, asc, count, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  list,
  listStatus,
  space,
  task,
  taskDependency,
  taskExternalLink,
  taskLink,
} from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { db } from "@/lib/db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import {
  type Actor,
  actorAgentId,
  READ_ONLY_ERROR,
  withActorSource,
} from "@/lib/services/actor";
import {
  actorAccessibleSpaceIds,
  actorCanAccessSpace,
  actorRequireEditAccess,
} from "@/lib/services/actor-access";
import type { SystemWriter } from "@/lib/services/system-writer";
import {
  effectiveTaskSpaceId,
  resolveTaskContext,
  type TaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import type { TaskServiceError } from "@/lib/services/task-service";
import { wouldCreateCycle } from "@/lib/task-dependency-cycle";
import {
  DUPLICATE_ALREADY_ERROR,
  DUPLICATE_CHAIN_ERROR,
  DUPLICATE_HAS_DUPLICATES_ERROR,
  EXTERNAL_LINK_LIMIT_ERROR,
  EXTERNAL_LINK_NOT_FOUND,
  EXTERNAL_TITLE_ERROR,
  EXTERNAL_URL_ERROR,
  type ExternalLinkKind,
  externalLinkLabel,
  LINK_CROSS_WORKSPACE_ERROR,
  LINK_CYCLE_ERROR,
  LINK_LIMIT_ERROR,
  LINK_SELF_ERROR,
  LINK_TARGET_NOT_FOUND,
  type LinkType,
  MAX_EXTERNAL_LINKS_PER_TASK,
  MAX_EXTERNAL_TITLE_LENGTH,
  MAX_TASK_LINKS_PER_TASK,
  normalizeRelatedPair,
  PR_STATE_KIND_ERROR,
  type PrState,
  parseExternalUrl,
  type TaskLinkKind,
} from "@/lib/task-links";
import { notDeleted } from "@/lib/task-visibility";

// Moved to lib/task-dependency-cycle.ts so the dependency action can use it
// without loading this module; re-exported here for the callers of the link
// service.
export { wouldCreateCycle };

export const EXTERNAL_LINK_REF_ERROR = "Give exactly one of linkId or url.";

// ─── Types ────────────────────────────────────────────────────────────────────

export type TaskLinkRef = {
  taskId: string;
  seqNumber: number;
  title: string;
  status: { name: string; color: string; type: string } | null;
  projectId: string;
  projectName: string;
};

export type TaskLinksView = {
  blockedBy: TaskLinkRef[];
  blocks: TaskLinkRef[];
  relatesTo: TaskLinkRef[];
  duplicateOf: TaskLinkRef | null;
  duplicates: TaskLinkRef[];
  // Linked tasks left out because they are in projects the viewer can't open.
  // Counts blockers too (Ruling 14).
  hiddenCount: number;
  // The same, for related and duplicate links only: what the Links section
  // of the task views notes, since blockers show in Dependencies.
  hiddenLinkCount: number;
  // This task is a duplicate whose original is in a project the viewer can't
  // open (`duplicateOf` is then null). A trashed original is absent, not
  // hidden. Not part of the MCP output.
  hiddenDuplicateOf: boolean;
};

export type ExternalLinkView = {
  id: string;
  kind: ExternalLinkKind;
  url: string;
  title: string | null;
  state: PrState | null;
  provider: "github" | "gitlab" | null;
  label: string;
  createdAt: string;
};

// What a List or Board card shows. Only live tasks in projects the viewer can
// open are counted. `isDuplicate` is true even when the original is in a
// project the viewer can't open; `duplicateOfNumber` is then null.
export type LinkSummary = {
  pullRequests: number;
  prState: PrState | null;
  linkedTasks: number;
  isDuplicate: boolean;
  duplicateOfNumber: number | null;
};

// A blocker or blocked task as `loadTaskDetail` already loads it.
export type LoadedBlocker = {
  taskId: string;
  seqNumber: number;
  title: string;
  statusName: string | null;
  statusColor: string | null;
  statusType: string | null;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Postgres unique violation, found on the error or anywhere down its causes
// (drizzle wraps the driver error).
function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if ((current as { code?: unknown }).code === "23505") {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

// Read-only check, the task's real location, then Edit on it.
async function editableTask(
  actor: Actor,
  taskId: string
): Promise<{ ctx: TaskContext } | TaskServiceError> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const ctx = await resolveTaskContext(taskId, actor);
  if (!ctx) {
    return { error: "Task not found" };
  }
  const err = await actorRequireEditAccess(actor, ctx.workspaceId, ctx.spaceId);
  if (err) {
    return err;
  }
  return { ctx };
}

// The target task and whether the actor may view it.
async function resolveTarget(
  actor: Actor,
  targetTaskId: string
): Promise<{ ctx: TaskContext; visible: boolean } | null> {
  const ctx = await resolveTaskContext(targetTaskId, actor);
  if (!ctx) {
    return null;
  }
  return {
    ctx,
    visible: await actorCanAccessSpace(actor, ctx.workspaceId, ctx.spaceId),
  };
}

// One refresh per task, each with its own task id and paths, so another
// person's open view of either task updates. (A single call carries one task
// id, and the realtime client ignores changes for a different open task.)
function refreshTasks(...contexts: TaskContext[]) {
  for (const c of contexts) {
    void refreshWorkspace(c.workspaceId, taskRevalidatePaths(c), {
      taskId: c.taskId,
    });
  }
}

// The activity row of a link or dependency names the other task only when
// both are in one project. The feed is readable by everyone who can open this
// task, and the other task's project may be closed to some of them.
function sameProject(a: TaskContext, b: TaskContext): boolean {
  return a.spaceId === b.spaceId;
}

async function taskNumber(taskId: string): Promise<number | undefined> {
  const [row] = await db
    .select({ seqNumber: task.seqNumber })
    .from(task)
    .where(and(eq(task.id, taskId), notDeleted()))
    .limit(1);
  return row?.seqNumber;
}

// The dependent task is the one that is blocked; the blocker is what it
// depends on. "blocked_by": the named task is dependent. "blocks": the target.
function dependencyEnds(
  taskId: string,
  targetTaskId: string,
  type: "blocks" | "blocked_by"
): { dependent: string; blocker: string } {
  return type === "blocked_by"
    ? { dependent: taskId, blocker: targetTaskId }
    : { dependent: targetTaskId, blocker: taskId };
}

// ─── Linking ──────────────────────────────────────────────────────────────────

export async function linkTasks(
  actor: Actor,
  input: { taskId: string; targetTaskId: string; type: LinkType }
): Promise<{ ok: true; changed: boolean } | TaskServiceError> {
  const source = await editableTask(actor, input.taskId);
  if ("error" in source) {
    return source;
  }
  const { ctx } = source;
  if (input.taskId === input.targetTaskId) {
    return { error: LINK_SELF_ERROR };
  }

  // Visibility comes before the workspace match, so a task in a project the
  // actor can't open reads as "not found" whichever workspace it is in.
  const found = await resolveTarget(actor, input.targetTaskId);
  if (!found?.visible) {
    return { error: LINK_TARGET_NOT_FOUND };
  }
  const target = found.ctx;
  if (target.workspaceId !== ctx.workspaceId) {
    return { error: LINK_CROSS_WORKSPACE_ERROR };
  }

  if (input.type === "blocks" || input.type === "blocked_by") {
    if (input.type === "blocks") {
      // "blocks" changes the target's blockers, so it needs Edit there too.
      const err = await actorRequireEditAccess(
        actor,
        target.workspaceId,
        target.spaceId
      );
      if (err) {
        return err;
      }
    }
    return linkDependency(actor, ctx, target, input.type);
  }
  return linkCard(actor, ctx, target, input.type);
}

async function linkDependency(
  actor: Actor,
  ctx: TaskContext,
  target: TaskContext,
  type: "blocks" | "blocked_by"
): Promise<{ ok: true; changed: boolean } | TaskServiceError> {
  const { dependent, blocker } = dependencyEnds(
    ctx.taskId,
    target.taskId,
    type
  );

  const [existing] = await db
    .select({ id: taskDependency.id })
    .from(taskDependency)
    .where(
      and(
        eq(taskDependency.taskId, dependent),
        eq(taskDependency.dependsOnTaskId, blocker)
      )
    )
    .limit(1);
  if (existing) {
    return { ok: true, changed: false };
  }
  if (await wouldCreateCycle(dependent, blocker)) {
    return { error: LINK_CYCLE_ERROR };
  }

  const inserted = await db
    .insert(taskDependency)
    .values({
      id: createId(),
      taskId: dependent,
      dependsOnTaskId: blocker,
      type: "BLOCKED_BY",
    })
    .onConflictDoNothing()
    .returning({ id: taskDependency.id });
  if (inserted.length === 0) {
    // A parallel request wrote the same row first.
    return { ok: true, changed: false };
  }

  // `depends_on_task_title` is what describeEvent() renders. The row is logged
  // on the dependent task, so the blocker's title goes in only when both are
  // in one project: anyone who can open the dependent task reads its feed.
  const blockerTitle = blocker === ctx.taskId ? ctx.title : target.title;
  await writeActivityLog(
    dependent,
    actor.userId,
    "dependency_added",
    withActorSource(actor, {
      dependsOnTaskId: blocker,
      ...(sameProject(ctx, target)
        ? { depends_on_task_title: blockerTitle }
        : {}),
    })
  );
  refreshTasks(ctx, target);
  return { ok: true, changed: true };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Takes a transaction-scoped advisory lock per task, in id order so two
// requests that touch the same pair can't deadlock. Links and external links
// use the same lock, so every add to one task runs one after the other.
async function lockTasks(tx: Tx, taskIds: string[]) {
  for (const id of [...new Set(taskIds)].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`);
  }
}

async function linkCard(
  actor: Actor,
  ctx: TaskContext,
  target: TaskContext,
  kind: TaskLinkKind
): Promise<{ ok: true; changed: boolean } | TaskServiceError> {
  // relates_to is stored once, smaller id first. duplicate_of keeps its
  // direction: the named task is the duplicate.
  const pair =
    kind === "relates_to"
      ? normalizeRelatedPair(ctx.taskId, target.taskId)
      : { taskId: ctx.taskId, targetTaskId: target.taskId };

  const ends = [ctx.taskId, target.taskId];
  const now = new Date();
  const values = {
    id: crypto.randomUUID(),
    workspaceId: ctx.workspaceId,
    ...pair,
    kind,
    createdBy: actor.userId,
    createdByAgentId: actorAgentId(actor) ?? null,
    createdAt: now,
    updatedAt: now,
  };

  let outcome: { ok: true; changed: boolean } | TaskServiceError;
  try {
    outcome = await db.transaction(async (tx) => {
      // Both tasks are locked before anything is counted, so two adds that
      // touch the same task run one after the other and the cap holds.
      await lockTasks(tx, ends);
      // Both tasks of the new link are live, so a row with an end in the
      // Trash is one whose other end was trashed. Such a row is absent as far
      // as the checks below go (it is hidden from every read, so a person
      // can't see it to remove it); only the caller's own duplicate_of row to
      // a trashed original has to be deleted, for the partial unique index.
      const linkedTask = alias(task, "linked_task");
      const linkedTarget = alias(task, "linked_target");
      const allRows = await tx
        .select({
          id: taskLink.id,
          taskId: taskLink.taskId,
          targetTaskId: taskLink.targetTaskId,
          kind: taskLink.kind,
          trashed: sql<boolean>`(${linkedTask.deletedAt} is not null or ${linkedTarget.deletedAt} is not null)`,
        })
        .from(taskLink)
        .leftJoin(linkedTask, eq(linkedTask.id, taskLink.taskId))
        .leftJoin(linkedTarget, eq(linkedTarget.id, taskLink.targetTaskId))
        .where(
          or(
            inArray(taskLink.taskId, ends),
            inArray(taskLink.targetTaskId, ends)
          )
        );
      const rows = allRows.filter((r) => !r.trashed);

      if (kind === "relates_to") {
        const same = rows.some(
          (r) =>
            r.kind === "relates_to" &&
            r.taskId === pair.taskId &&
            r.targetTaskId === pair.targetTaskId
        );
        if (same) {
          return { ok: true as const, changed: false };
        }
      } else {
        const own = rows.find(
          (r) => r.kind === "duplicate_of" && r.taskId === ctx.taskId
        );
        if (own) {
          return own.targetTaskId === target.taskId
            ? { ok: true as const, changed: false }
            : { error: DUPLICATE_ALREADY_ERROR };
        }
        // No chains, in either direction: the original can't itself be a
        // duplicate, and a task that has duplicates can't become one.
        if (
          rows.some(
            (r) => r.kind === "duplicate_of" && r.taskId === target.taskId
          )
        ) {
          return { error: DUPLICATE_CHAIN_ERROR };
        }
        if (
          rows.some(
            (r) => r.kind === "duplicate_of" && r.targetTaskId === ctx.taskId
          )
        ) {
          return { error: DUPLICATE_HAS_DUPLICATES_ERROR };
        }
      }

      // A link touches both tasks, so neither may be at the cap.
      for (const end of ends) {
        const touching = rows.filter(
          (r) => r.taskId === end || r.targetTaskId === end
        ).length;
        if (touching >= MAX_TASK_LINKS_PER_TASK) {
          return { error: LINK_LIMIT_ERROR };
        }
      }

      if (kind === "duplicate_of") {
        const staleOwn = allRows.find(
          (r) =>
            r.trashed && r.kind === "duplicate_of" && r.taskId === ctx.taskId
        );
        if (staleOwn) {
          await tx.delete(taskLink).where(eq(taskLink.id, staleOwn.id));
        }
      }

      const inserted =
        kind === "relates_to"
          ? await tx
              .insert(taskLink)
              .values(values)
              .onConflictDoNothing()
              .returning({ id: taskLink.id })
          : // No ON CONFLICT here: the partial unique index (one original per
            // duplicate) must raise so a different target can be told apart
            // from a retry of the same link.
            await tx
              .insert(taskLink)
              .values(values)
              .returning({ id: taskLink.id });
      return { ok: true as const, changed: inserted.length > 0 };
    });
  } catch (error) {
    if (kind !== "duplicate_of" || !isUniqueViolation(error)) {
      throw error;
    }
    // The transaction is rolled back; read the winner outside it.
    const [winner] = await db
      .select({ targetTaskId: taskLink.targetTaskId })
      .from(taskLink)
      .where(
        and(eq(taskLink.taskId, ctx.taskId), eq(taskLink.kind, "duplicate_of"))
      )
      .limit(1);
    return winner?.targetTaskId === target.taskId
      ? { ok: true, changed: false }
      : { error: DUPLICATE_ALREADY_ERROR };
  }
  if ("error" in outcome || !outcome.changed) {
    return outcome;
  }

  const named = sameProject(ctx, target);
  const number = named ? await taskNumber(target.taskId) : undefined;
  await writeActivityLog(
    ctx.taskId,
    actor.userId,
    "link_added",
    withActorSource(actor, {
      kind,
      targetTaskId: target.taskId,
      ...(named ? { target_title: target.title } : {}),
      ...(number === undefined ? {} : { target_number: number }),
    })
  );
  refreshTasks(ctx, target);
  return { ok: true, changed: true };
}

export async function unlinkTasks(
  actor: Actor,
  input: { taskId: string; targetTaskId: string; type: LinkType }
): Promise<{ ok: true; changed: boolean } | TaskServiceError> {
  const source = await editableTask(actor, input.taskId);
  if ("error" in source) {
    return source;
  }
  const { ctx } = source;
  if (input.taskId === input.targetTaskId) {
    return { error: LINK_SELF_ERROR };
  }

  // The target's visibility is not required: the row lives on a task the actor
  // can see, so a link to a project the actor can't open can still be removed
  // by id. What the actor can't see is never named in the activity row.
  const found = await resolveTarget(actor, input.targetTaskId);
  const visible = found?.visible === true;
  const target = visible ? found.ctx : null;
  if (target && target.workspaceId !== ctx.workspaceId) {
    return { error: LINK_CROSS_WORKSPACE_ERROR };
  }

  if (input.type === "blocks" || input.type === "blocked_by") {
    if (input.type === "blocks") {
      if (!target) {
        return { error: LINK_TARGET_NOT_FOUND };
      }
      const err = await actorRequireEditAccess(
        actor,
        target.workspaceId,
        target.spaceId
      );
      if (err) {
        return err;
      }
    }
    const { dependent, blocker } = dependencyEnds(
      ctx.taskId,
      input.targetTaskId,
      input.type
    );
    const deleted = await db
      .delete(taskDependency)
      .where(
        and(
          eq(taskDependency.taskId, dependent),
          eq(taskDependency.dependsOnTaskId, blocker)
        )
      )
      .returning({ id: taskDependency.id });
    if (deleted.length === 0) {
      return { ok: true, changed: false };
    }
    const blockerTitle = blocker === ctx.taskId ? ctx.title : target?.title;
    await writeActivityLog(
      dependent,
      actor.userId,
      "dependency_removed",
      withActorSource(actor, {
        dependsOnTaskId: blocker,
        ...(target && sameProject(ctx, target) && blockerTitle !== undefined
          ? { depends_on_task_title: blockerTitle }
          : {}),
      })
    );
    refreshTasks(...(target ? [ctx, target] : [ctx]));
    return { ok: true, changed: true };
  }

  const pair =
    input.type === "relates_to"
      ? normalizeRelatedPair(ctx.taskId, input.targetTaskId)
      : { taskId: ctx.taskId, targetTaskId: input.targetTaskId };
  const deleted = await db
    .delete(taskLink)
    .where(
      and(
        eq(taskLink.taskId, pair.taskId),
        eq(taskLink.targetTaskId, pair.targetTaskId),
        eq(taskLink.kind, input.type)
      )
    )
    .returning({ id: taskLink.id });
  if (deleted.length === 0) {
    return { ok: true, changed: false };
  }

  const named = target !== null && sameProject(ctx, target);
  const number = named ? await taskNumber(target.taskId) : undefined;
  await writeActivityLog(
    ctx.taskId,
    actor.userId,
    "link_removed",
    withActorSource(actor, {
      kind: input.type,
      targetTaskId: input.targetTaskId,
      ...(named ? { target_title: target.title } : {}),
      ...(number === undefined ? {} : { target_number: number }),
    })
  );
  refreshTasks(...(target ? [ctx, target] : [ctx]));
  return { ok: true, changed: true };
}

// ─── External links ───────────────────────────────────────────────────────────

type ExternalRow = {
  id: string;
  kind: ExternalLinkKind;
  url: string;
  title: string | null;
  state: PrState | null;
  provider: "github" | "gitlab" | null;
  createdAt: Date;
};

const externalColumns = {
  id: taskExternalLink.id,
  kind: taskExternalLink.kind,
  url: taskExternalLink.url,
  title: taskExternalLink.title,
  state: taskExternalLink.state,
  provider: taskExternalLink.provider,
  createdAt: taskExternalLink.createdAt,
};

function externalView(row: ExternalRow): ExternalLinkView {
  return {
    id: row.id,
    kind: row.kind,
    url: row.url,
    title: row.title,
    state: row.state,
    provider: row.provider,
    label: externalLinkLabel(row.url, row.kind),
    createdAt: row.createdAt.toISOString(),
  };
}

// An empty title is no title.
function cleanTitle(title: string | null | undefined): string | null {
  const trimmed = title?.trim();
  return trimmed ? trimmed : null;
}

// True for a title longer than 200 characters once trimmed.
function titleTooLong(title: string | null | undefined): boolean {
  return [...(title?.trim() ?? "")].length > MAX_EXTERNAL_TITLE_LENGTH;
}

// The rows of one task that an add of this url would land on: the same url, or
// the same object under another spelling (the provider's own key).
function sameLinkWhere(
  taskId: string,
  workspaceId: string,
  parsed: { url: string; externalId: string | null }
) {
  return and(
    eq(taskExternalLink.taskId, taskId),
    // The task row already fixes the workspace; repeating it here means a wrong
    // id (a system writer's, say) matches nothing.
    eq(taskExternalLink.workspaceId, workspaceId),
    parsed.externalId
      ? or(
          eq(taskExternalLink.url, parsed.url),
          eq(taskExternalLink.externalId, parsed.externalId)
        )
      : eq(taskExternalLink.url, parsed.url)
  );
}

function externalMeta(actor: Actor, row: Pick<ExternalRow, "kind" | "url">) {
  return withActorSource(actor, {
    kind: row.kind,
    url: row.url,
    label: externalLinkLabel(row.url, row.kind),
  });
}

type ExternalOutcome =
  | TaskServiceError
  | {
      link: ExternalRow;
      created: boolean;
      event: "external_link_added" | "external_link_updated" | null;
      // `keepTerminalState` dropped the incoming state: a stale event.
      stateKept?: boolean;
    }
  // `atLimit: "skip"` only: the task already has the most external links.
  | { skipped: true };

// The pull request states a late event must not take a link back from.
const TERMINAL_PR_STATES: readonly PrState[] = ["merged", "closed"];

// The upsert shared by `addExternalLink` (a person or an agent) and
// `upsertExternalLinkRow` (the webhook). The same url, or the same object under
// another spelling (the provider's own key), is one link. Everything from the
// lookup to the insert runs under the task's lock (the one linkCard takes), so
// the count and the insert can't interleave with another add to this task. The
// caller writes the activity row and refreshes after the commit.
//
// `keepTerminalState` (webhook only): an incoming `open` or `draft` does not
// take a merged or closed link back, because GitHub delivers concurrently and an
// old `opened` can arrive after the merge. A reopen passes false.
async function upsertExternalLinkTx(
  tx: Tx,
  a: {
    taskId: string;
    workspaceId: string;
    parsed: {
      url: string;
      externalId: string | null;
      provider: ExternalRow["provider"];
    };
    kind: ExternalLinkKind;
    input: {
      kind?: ExternalLinkKind;
      title?: string | null;
      state?: PrState | null;
    };
    createdBy: string;
    createdByAgentId: string | null;
    atLimit: "refuse" | "skip";
    keepTerminalState?: boolean;
  }
): Promise<ExternalOutcome> {
  const { taskId, workspaceId, parsed, kind } = a;
  const input = a.input;
  await lockTasks(tx, [taskId]);
  const matches = await tx
    .select(externalColumns)
    .from(taskExternalLink)
    .where(sameLinkWhere(taskId, workspaceId, parsed))
    // Oldest first, so the same row wins every time.
    .orderBy(asc(taskExternalLink.createdAt), asc(taskExternalLink.id));
  const existing = matches.find((m) => m.url === parsed.url) ?? matches[0];

  if (existing) {
    if (
      a.keepTerminalState &&
      existing.state &&
      TERMINAL_PR_STATES.includes(existing.state) &&
      (input.state === "open" || input.state === "draft")
    ) {
      // A stale event: the link, its state and its title stay as they are.
      return { link: existing, created: false, event: null, stateKept: true };
    }
    const newKind = input.kind ?? existing.kind;
    if (input.state && newKind !== "pull_request") {
      return { error: PR_STATE_KIND_ERROR };
    }
    const patch = changedFields(existing, newKind, input);
    if (patch === null) {
      return { link: existing, created: false, event: null };
    }
    await tx
      .update(taskExternalLink)
      .set({ ...patch.set, updatedAt: new Date() })
      .where(
        and(
          eq(taskExternalLink.id, existing.id),
          eq(taskExternalLink.workspaceId, workspaceId)
        )
      );
    return {
      link: { ...existing, ...patch.set },
      created: false,
      event: "external_link_updated" as const,
    };
  }

  const [{ n }] = await tx
    .select({ n: count() })
    .from(taskExternalLink)
    .where(eq(taskExternalLink.taskId, taskId));
  if (n >= MAX_EXTERNAL_LINKS_PER_TASK) {
    return a.atLimit === "skip"
      ? { skipped: true }
      : { error: EXTERNAL_LINK_LIMIT_ERROR };
  }

  const now = new Date();
  const row: ExternalRow = {
    id: crypto.randomUUID(),
    kind,
    url: parsed.url,
    title: cleanTitle(input.title),
    state: input.state ?? null,
    provider: parsed.provider,
    createdAt: now,
  };
  const inserted = await tx
    .insert(taskExternalLink)
    .values({
      ...row,
      workspaceId,
      taskId,
      externalId: parsed.externalId,
      createdBy: a.createdBy,
      createdByAgentId: a.createdByAgentId,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning({
      id: taskExternalLink.id,
      createdAt: taskExternalLink.createdAt,
    });
  if (inserted.length === 0) {
    // ON CONFLICT DO NOTHING means a unique index refused the row: the same
    // url, or the same provider key under another spelling. Another writer
    // that doesn't take the lock got there first, so that row is the link
    // (an idempotent add).
    const [winner] = await tx
      .select(externalColumns)
      .from(taskExternalLink)
      .where(sameLinkWhere(taskId, workspaceId, parsed))
      .orderBy(asc(taskExternalLink.createdAt), asc(taskExternalLink.id))
      .limit(1);
    return winner
      ? { link: winner, created: false, event: null }
      : { error: EXTERNAL_LINK_NOT_FOUND };
  }
  return {
    link: { ...row, createdAt: inserted[0].createdAt ?? now },
    created: true,
    event: "external_link_added" as const,
  };
}

export async function addExternalLink(
  actor: Actor,
  taskId: string,
  input: {
    url: string;
    kind?: ExternalLinkKind;
    title?: string | null;
    state?: PrState | null;
  }
): Promise<
  { ok: true; created: boolean; link: ExternalLinkView } | TaskServiceError
> {
  const source = await editableTask(actor, taskId);
  if ("error" in source) {
    return source;
  }
  const { ctx } = source;

  const parsed = parseExternalUrl(input.url);
  if (!parsed) {
    return { error: EXTERNAL_URL_ERROR };
  }
  const kind = input.kind ?? parsed.kind;
  if (input.state && kind !== "pull_request") {
    return { error: PR_STATE_KIND_ERROR };
  }
  if (titleTooLong(input.title)) {
    return { error: EXTERNAL_TITLE_ERROR };
  }

  const outcome = await db.transaction((tx) =>
    upsertExternalLinkTx(tx, {
      taskId,
      workspaceId: ctx.workspaceId,
      parsed,
      kind,
      input,
      createdBy: actor.userId,
      createdByAgentId: actorAgentId(actor) ?? null,
      atLimit: "refuse",
    })
  );

  if ("error" in outcome) {
    return { error: outcome.error };
  }
  if ("skipped" in outcome) {
    // Only the system path skips; this one refuses at the limit.
    return { error: EXTERNAL_LINK_LIMIT_ERROR };
  }
  if (outcome.event) {
    await writeActivityLog(
      taskId,
      actor.userId,
      outcome.event,
      externalMeta(actor, outcome.link)
    );
    refreshTasks(ctx);
  }
  return {
    ok: true,
    created: outcome.created,
    link: externalView(outcome.link),
  };
}

// Links a pull request or branch to a card for the GitHub webhook. No Actor and
// no permission check: the binding authorized the call, so the lookups and the
// writes are scoped by `workspaceId`. A task that already holds the most
// external links gets no new one (`skipped`), not an error. The activity row
// names the writer and its delivery; the caller refreshes the workspace once
// per changed task.
//
// `stateKept`: a merged or closed pull request keeps its state against a late
// open or draft event (see `keepTerminalState`), and the result says so, so the
// caller can treat the whole event as a no-op on this card.
//
// A null title or null state is "nothing to say", not "clear it": it never
// removes a title a person gave the link or a state already stored.
export async function upsertExternalLinkRow(
  input: {
    taskId: string;
    workspaceId: string;
    kind: "pull_request" | "branch";
    url: string;
    externalId: string;
    title: string | null;
    state: PrState | null;
    provider: "github";
    // Keep a merged or closed pull request from going back to open or draft
    // (see upsertExternalLinkTx). The webhook passes false for a `reopened`.
    keepTerminalState?: boolean;
  },
  writer: SystemWriter
): Promise<{
  created: boolean;
  changed: boolean;
  skipped: boolean;
  // A merged or closed pull request kept its state against a late open or
  // draft event: the whole event is a no-op on this link.
  stateKept: boolean;
}> {
  const title = input.title
    ? [...input.title].slice(0, MAX_EXTERNAL_TITLE_LENGTH).join("")
    : null;
  const outcome = await db.transaction((tx) =>
    upsertExternalLinkTx(tx, {
      taskId: input.taskId,
      workspaceId: input.workspaceId,
      parsed: {
        url: input.url,
        externalId: input.externalId,
        provider: input.provider,
      },
      kind: input.kind,
      // A null title or state is "nothing to say": it never clears a title a
      // person gave the link.
      input: {
        kind: input.kind,
        title: title ?? undefined,
        state: input.state ?? undefined,
      },
      createdBy: writer.userId,
      createdByAgentId: null,
      atLimit: "skip",
      keepTerminalState: input.keepTerminalState,
    })
  );
  if ("error" in outcome || "skipped" in outcome) {
    return { created: false, changed: false, skipped: true, stateKept: false };
  }
  if (outcome.event) {
    await writeActivityLog(input.taskId, writer.userId, outcome.event, {
      kind: outcome.link.kind,
      url: outcome.link.url,
      label: externalLinkLabel(outcome.link.url, outcome.link.kind),
      ...writer.meta,
    });
  }
  return {
    created: outcome.created,
    changed: outcome.event !== null,
    skipped: false,
    stateKept: outcome.stateKept === true,
  };
}

// The fields of `existing` that `input` would change, or null for none. A
// kind that leaves pull_request drops the state, since the database allows a
// state on pull requests only.
function changedFields(
  existing: ExternalRow,
  newKind: ExternalLinkKind,
  input: {
    title?: string | null;
    state?: PrState | null;
  }
): { set: Partial<Pick<ExternalRow, "kind" | "title" | "state">> } | null {
  const set: Partial<Pick<ExternalRow, "kind" | "title" | "state">> = {};
  if (newKind !== existing.kind) {
    set.kind = newKind;
  }
  if (input.title !== undefined) {
    const title = cleanTitle(input.title);
    if (title !== existing.title) {
      set.title = title;
    }
  }
  let newState: PrState | null = null;
  if (input.state === undefined) {
    newState = newKind === "pull_request" ? existing.state : null;
  } else {
    newState = input.state;
  }
  if (newState !== existing.state) {
    set.state = newState;
  }
  return Object.keys(set).length === 0 ? null : { set };
}

export async function updateExternalLink(
  actor: Actor,
  linkId: string,
  patch: { title?: string | null; state?: PrState | null }
): Promise<{ ok: true; link: ExternalLinkView } | TaskServiceError> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  if (titleTooLong(patch.title)) {
    return { error: EXTERNAL_TITLE_ERROR };
  }
  const [row] = await db
    .select({ ...externalColumns, taskId: taskExternalLink.taskId })
    .from(taskExternalLink)
    .where(eq(taskExternalLink.id, linkId))
    .limit(1);
  if (!row) {
    return { error: EXTERNAL_LINK_NOT_FOUND };
  }
  // A link on a task the actor can't reach is not found, not forbidden.
  const ctx = await resolveTaskContext(row.taskId, actor);
  if (!ctx) {
    return { error: EXTERNAL_LINK_NOT_FOUND };
  }
  const err = await actorRequireEditAccess(actor, ctx.workspaceId, ctx.spaceId);
  if (err) {
    return err;
  }
  if (patch.state && row.kind !== "pull_request") {
    return { error: PR_STATE_KIND_ERROR };
  }

  const changes = changedFields(row, row.kind, patch);
  if (changes === null) {
    return { ok: true, link: externalView(row) };
  }
  await db
    .update(taskExternalLink)
    .set({ ...changes.set, updatedAt: new Date() })
    .where(eq(taskExternalLink.id, linkId));
  const link = { ...row, ...changes.set };
  await writeActivityLog(
    row.taskId,
    actor.userId,
    "external_link_updated",
    externalMeta(actor, link)
  );
  refreshTasks(ctx);
  return { ok: true, link: externalView(link) };
}

export async function removeExternalLink(
  actor: Actor,
  taskId: string,
  ref: { linkId?: string; url?: string }
): Promise<{ ok: true; changed: boolean } | TaskServiceError> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  if ((ref.linkId === undefined) === (ref.url === undefined)) {
    return { error: EXTERNAL_LINK_REF_ERROR };
  }
  // Any spelling of a pull request url finds the one stored link.
  let which: SQL | undefined =
    ref.linkId === undefined ? undefined : eq(taskExternalLink.id, ref.linkId);
  if (ref.url !== undefined) {
    const parsed = parseExternalUrl(ref.url);
    if (!parsed) {
      return { error: EXTERNAL_URL_ERROR };
    }
    // The stored url keeps the case it was typed in, so the provider's own
    // key (lower case) finds the link whatever spelling was given.
    which = parsed.externalId
      ? or(
          eq(taskExternalLink.url, parsed.url),
          eq(taskExternalLink.externalId, parsed.externalId)
        )
      : eq(taskExternalLink.url, parsed.url);
  }

  const source = await editableTask(actor, taskId);
  if ("error" in source) {
    return source;
  }
  const { ctx } = source;

  // Only this task's own rows can match.
  const deleted = await db
    .delete(taskExternalLink)
    .where(and(eq(taskExternalLink.taskId, taskId), which))
    .returning({
      id: taskExternalLink.id,
      kind: taskExternalLink.kind,
      url: taskExternalLink.url,
    });
  if (deleted.length === 0) {
    return { ok: true, changed: false };
  }
  await Promise.all(
    deleted.map((row) =>
      writeActivityLog(
        taskId,
        actor.userId,
        "external_link_removed",
        externalMeta(actor, row)
      )
    )
  );
  refreshTasks(ctx);
  return { ok: true, changed: true };
}

// ─── Reading ──────────────────────────────────────────────────────────────────

type PlacedRow = {
  taskId: string;
  seqNumber: number;
  title: string;
  statusName: string | null;
  statusColor: string | null;
  statusType: string | null;
  projectId: string | null;
  projectName: string | null;
};

function toRef(row: PlacedRow): TaskLinkRef {
  return {
    taskId: row.taskId,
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
    projectId: row.projectId ?? "",
    projectName: row.projectName ?? "",
  };
}

const bySeq = (a: TaskLinkRef, b: TaskLinkRef) => a.seqNumber - b.seqNumber;

// The columns every "other end of a link" read shares: the task, its status
// and the project it really lives in.
const placedColumns = {
  taskId: task.id,
  seqNumber: task.seqNumber,
  title: task.title,
  statusName: listStatus.name,
  statusColor: listStatus.color,
  statusType: listStatus.type,
  projectId: effectiveTaskSpaceId,
  projectName: space.name,
};

// Blockers and blocked tasks for a task whose detail has not loaded them.
function loadBlockers(taskId: string, side: "blockedBy" | "blocks") {
  const own =
    side === "blockedBy"
      ? taskDependency.taskId
      : taskDependency.dependsOnTaskId;
  const other =
    side === "blockedBy"
      ? taskDependency.dependsOnTaskId
      : taskDependency.taskId;
  return db
    .select(placedColumns)
    .from(taskDependency)
    .innerJoin(task, eq(other, task.id))
    .leftJoin(list, eq(list.id, task.listId))
    .leftJoin(listStatus, eq(listStatus.id, task.statusId))
    .leftJoin(space, eq(space.id, effectiveTaskSpaceId))
    .where(and(eq(own, taskId), notDeleted()));
}

// The links of one task as the viewer may see them. Linked tasks in projects
// the viewer can't open are left out and counted in `hiddenCount`.
//
// `loaded` is the blocker and blocked rows `loadTaskDetail` already read: they
// are reused instead of selected again, and only their real project is looked
// up (one select, skipped when there are none). Without it the blockers are
// read here, so the function also works on its own.
export async function loadTaskLinks(
  actor: Actor,
  ctx: TaskContext,
  loaded?: { blockedBy: LoadedBlocker[]; blocks: LoadedBlocker[] }
): Promise<{ links: TaskLinksView; externalLinks: ExternalLinkView[] }> {
  // The accessible list leaves archived projects out. This task's own project
  // has already passed the View check, so its links stay visible when it is
  // archived.
  const accessible = new Set(
    await actorAccessibleSpaceIds(actor, ctx.workspaceId)
  );
  accessible.add(ctx.spaceId);

  let blockedByRows: PlacedRow[];
  let blocksRows: PlacedRow[];
  if (loaded) {
    // `task.spaceId` on the loaded rows can be null (subtasks) or stale, so
    // the project comes from the same rule every access check uses.
    const ids = [
      ...new Set([...loaded.blockedBy, ...loaded.blocks].map((r) => r.taskId)),
    ];
    const places =
      ids.length === 0
        ? []
        : await db
            .select({
              id: task.id,
              projectId: effectiveTaskSpaceId,
              projectName: space.name,
            })
            .from(task)
            .leftJoin(list, eq(list.id, task.listId))
            .leftJoin(space, eq(space.id, effectiveTaskSpaceId))
            .where(and(inArray(task.id, ids), notDeleted()));
    const placeOf = new Map(places.map((p) => [p.id, p]));
    const place = (r: LoadedBlocker): PlacedRow => ({
      ...r,
      projectId: placeOf.get(r.taskId)?.projectId ?? null,
      projectName: placeOf.get(r.taskId)?.projectName ?? null,
    });
    blockedByRows = loaded.blockedBy.map(place);
    blocksRows = loaded.blocks.map(place);
  } else {
    blockedByRows = await loadBlockers(ctx.taskId, "blockedBy");
    blocksRows = await loadBlockers(ctx.taskId, "blocks");
  }

  // task_link rows in either direction. The other end is whichever side is
  // not this task.
  const linkRows = await db
    .select({
      ...placedColumns,
      kind: taskLink.kind,
      sourceId: taskLink.taskId,
    })
    .from(taskLink)
    .innerJoin(
      task,
      eq(
        task.id,
        sql`case when ${taskLink.taskId} = ${ctx.taskId} then ${taskLink.targetTaskId} else ${taskLink.taskId} end`
      )
    )
    .leftJoin(list, eq(list.id, task.listId))
    .leftJoin(listStatus, eq(listStatus.id, task.statusId))
    .leftJoin(space, eq(space.id, effectiveTaskSpaceId))
    .where(
      and(
        or(
          eq(taskLink.taskId, ctx.taskId),
          eq(taskLink.targetTaskId, ctx.taskId)
        ),
        notDeleted()
      )
    )
    .orderBy(asc(task.seqNumber));

  const externalRows = await db
    .select(externalColumns)
    .from(taskExternalLink)
    .where(eq(taskExternalLink.taskId, ctx.taskId))
    .orderBy(asc(taskExternalLink.createdAt), asc(taskExternalLink.id));

  let hiddenCount = 0;
  let hiddenLinkCount = 0;
  const visibleRefs = (
    rows: PlacedRow[],
    countsAsLink: boolean
  ): TaskLinkRef[] => {
    const shown: TaskLinkRef[] = [];
    for (const row of rows) {
      if (row.projectId !== null && accessible.has(row.projectId)) {
        shown.push(toRef(row));
      } else {
        hiddenCount += 1;
        if (countsAsLink) {
          hiddenLinkCount += 1;
        }
      }
    }
    return shown.sort(bySeq);
  };

  // `duplicate_of` rows whose source is this task name its original; the
  // others are copies of this task. Blockers are not links here: they count
  // in `hiddenCount` only.
  const blockedBy = visibleRefs(blockedByRows, false);
  const blocks = visibleRefs(blocksRows, false);
  const relatesTo = visibleRefs(
    linkRows.filter((r) => r.kind === "relates_to"),
    true
  );
  const duplicateOf =
    visibleRefs(
      linkRows.filter(
        (r) => r.kind === "duplicate_of" && r.sourceId === ctx.taskId
      ),
      true
    )[0] ?? null;
  const duplicates = visibleRefs(
    linkRows.filter(
      (r) => r.kind === "duplicate_of" && r.sourceId !== ctx.taskId
    ),
    true
  );
  // The rows above exclude trashed tasks, so only a live original in a closed
  // project is hidden.
  const hiddenDuplicateOf = linkRows.some(
    (r) =>
      r.kind === "duplicate_of" &&
      r.sourceId === ctx.taskId &&
      !(r.projectId !== null && accessible.has(r.projectId))
  );

  return {
    links: {
      blockedBy,
      blocks,
      relatesTo,
      duplicateOf,
      duplicates,
      hiddenCount,
      hiddenLinkCount,
      hiddenDuplicateOf,
    },
    externalLinks: externalRows.map(externalView),
  };
}

// The best state first: an open pull request outranks a merged one.
const PR_STATE_RANK: PrState[] = ["open", "draft", "merged", "closed"];

// Link indicators for a page of cards, in three selects whatever the page
// size. Only live tasks (not in the Trash) in projects the viewer can open
// are counted, so a count or a task number never reveals a hidden task.
// `accessibleSpaceIds` is the viewer's own list (the page already has it).
// That list leaves archived projects out, so the page passes the project it is
// showing as `viewedSpaceId` (already checked for View) to keep same-project
// links visible there.
export async function loadLinkSummaries(
  taskIds: string[],
  accessibleSpaceIds: readonly string[],
  viewedSpaceId?: string
): Promise<Map<string, LinkSummary>> {
  const summaries = new Map<string, LinkSummary>();
  if (taskIds.length === 0) {
    return summaries;
  }
  const accessible = new Set(accessibleSpaceIds);
  if (viewedSpaceId) {
    accessible.add(viewedSpaceId);
  }
  const summaryOf = (id: string): LinkSummary => {
    let s = summaries.get(id);
    if (!s) {
      s = {
        pullRequests: 0,
        prState: null,
        linkedTasks: 0,
        isDuplicate: false,
        duplicateOfNumber: null,
      };
      summaries.set(id, s);
    }
    return s;
  };

  // The three reads don't depend on each other, so they run together. Links
  // where the card is the source, then where it is the target: each joins the
  // other end's task row, so the Trash filter and the real project apply to it.
  const [prRows, asSource, asTarget] = await Promise.all([
    db
      .select({
        taskId: taskExternalLink.taskId,
        state: taskExternalLink.state,
        n: count(),
      })
      .from(taskExternalLink)
      .where(
        and(
          inArray(taskExternalLink.taskId, taskIds),
          eq(taskExternalLink.kind, "pull_request")
        )
      )
      .groupBy(taskExternalLink.taskId, taskExternalLink.state),
    db
      .select({
        owner: taskLink.taskId,
        kind: taskLink.kind,
        seqNumber: task.seqNumber,
        projectId: effectiveTaskSpaceId,
      })
      .from(taskLink)
      .innerJoin(task, eq(task.id, taskLink.targetTaskId))
      .leftJoin(list, eq(list.id, task.listId))
      .where(and(inArray(taskLink.taskId, taskIds), notDeleted())),
    db
      .select({
        owner: taskLink.targetTaskId,
        kind: taskLink.kind,
        seqNumber: task.seqNumber,
        projectId: effectiveTaskSpaceId,
      })
      .from(taskLink)
      .innerJoin(task, eq(task.id, taskLink.taskId))
      .leftJoin(list, eq(list.id, task.listId))
      .where(and(inArray(taskLink.targetTaskId, taskIds), notDeleted())),
  ]);

  for (const row of prRows) {
    const s = summaryOf(row.taskId);
    s.pullRequests += row.n;
    if (
      row.state &&
      (s.prState === null ||
        PR_STATE_RANK.indexOf(row.state) < PR_STATE_RANK.indexOf(s.prState))
    ) {
      s.prState = row.state;
    }
  }

  for (const row of asSource) {
    const canSee = row.projectId !== null && accessible.has(row.projectId);
    const s = summaryOf(row.owner);
    if (canSee) {
      s.linkedTasks += 1;
    }
    if (row.kind === "duplicate_of") {
      s.isDuplicate = true;
      s.duplicateOfNumber = canSee ? row.seqNumber : null;
    }
  }
  for (const row of asTarget) {
    if (row.projectId !== null && accessible.has(row.projectId)) {
      summaryOf(row.owner).linkedTasks += 1;
    }
  }

  // A card whose only links are hidden has nothing to show.
  for (const [id, s] of summaries) {
    if (s.pullRequests === 0 && s.linkedTasks === 0 && !s.isDuplicate) {
      summaries.delete(id);
    }
  }
  return summaries;
}
