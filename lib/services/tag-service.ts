import { and, asc, eq, ilike, inArray, type SQL, sql } from "drizzle-orm";
import { tag, taskTag } from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { db } from "@/lib/db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import {
  type Actor,
  READ_ONLY_ERROR,
  withActorSource,
} from "@/lib/services/actor";
import { actorRequireEditAccess } from "@/lib/services/actor-access";
import {
  encodeCursor,
  INVALID_CURSOR_ERROR,
  pageOf,
  readCursor,
} from "@/lib/services/cursor";
import {
  resolveTaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import type { TaskServiceError } from "@/lib/services/task-service";
import { actorCanUseWorkspace } from "@/lib/services/workspace-gate";
import { findOrCreateTagsByNames } from "@/lib/tags";

export const TAGS_NOT_FOUND_ERROR =
  "One or more tags don't exist. Use list_tags, or pass createMissing: true.";
export const AGENT_TAG_CREATE_ERROR =
  "Agents can't create tags. Use list_tags to find existing ones.";
export const TAG_NAME_ERROR = "Tag names are 1 to 50 characters.";

const MAX_TAG_NAME_LENGTH = 50;
const DEFAULT_TAG_LIMIT = 100;
const MAX_TAG_LIMIT = 200;

export type TagView = { id: string; name: string; color: string };

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_TAG_LIMIT;
  }
  return Math.min(Math.max(Math.floor(value), 1), MAX_TAG_LIMIT);
}

// Escapes the characters LIKE treats as wildcards.
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
}

// ─── listTags ─────────────────────────────────────────────────────────────────

// The workspace's tags ordered by lower(name), then id. `query` is a
// case-insensitive substring of the name.
export async function listTags(
  actor: Actor,
  opts: { workspaceId: string; query?: string; limit?: number; cursor?: string }
): Promise<
  { ok: true; items: TagView[]; nextCursor: string | null } | TaskServiceError
> {
  const after = opts.cursor ? readCursor("tags", opts.cursor) : null;
  if (opts.cursor && !after) {
    return { error: INVALID_CURSOR_ERROR };
  }
  if (!(await actorCanUseWorkspace(actor, opts.workspaceId))) {
    return { error: "Workspace not found" };
  }

  const conditions: SQL[] = [eq(tag.workspaceId, opts.workspaceId)];
  const text = opts.query?.trim();
  if (text) {
    conditions.push(ilike(tag.name, likePattern(text)));
  }
  if (after) {
    conditions.push(
      sql`(lower(${tag.name}), ${tag.id}) > (lower(${after.n}), ${after.i})`
    );
  }
  const limit = clampLimit(opts.limit);
  const rows = await db
    .select({ id: tag.id, name: tag.name, color: tag.color })
    .from(tag)
    .where(and(...conditions))
    .orderBy(sql`lower(${tag.name})`, asc(tag.id))
    .limit(limit + 1);

  const { items, hasMore } = pageOf(rows, limit);
  const last = items[items.length - 1];
  return {
    ok: true,
    items,
    nextCursor:
      hasMore && last
        ? encodeCursor("tags", { n: last.name, i: last.id })
        : null,
  };
}

// ─── Resolving names ──────────────────────────────────────────────────────────

type NamedTag = { id: string; name: string };

// "create": missing names are created. "require": missing names are an error.
// "ignore": missing names are skipped.
type MissingMode = "create" | "require" | "ignore";

// A name is 1 to 50 characters once trimmed.
function isBadTagName(raw: string): boolean {
  const { length } = [...raw.trim()];
  return length === 0 || length > MAX_TAG_NAME_LENGTH;
}

async function resolveTags(
  actor: Actor,
  workspaceId: string,
  names: string[],
  mode: MissingMode
): Promise<{ ok: true; tags: NamedTag[] } | TaskServiceError> {
  if (names.some(isBadTagName)) {
    return { error: TAG_NAME_ERROR };
  }
  // One entry per name ignoring case, in the order given.
  const wanted = new Map<string, string>();
  for (const raw of names) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (!wanted.has(key)) {
      wanted.set(key, name);
    }
  }
  if (wanted.size === 0) {
    return { ok: true, tags: [] };
  }

  // Oldest first. Names are unique per workspace only by exact case, so "Bug"
  // and "bug" can both exist: the exact-case match wins, else the oldest.
  const found = await db
    .select({ id: tag.id, name: tag.name })
    .from(tag)
    .where(
      and(
        eq(tag.workspaceId, workspaceId),
        inArray(sql`lower(${tag.name})`, [...wanted.keys()])
      )
    )
    .orderBy(asc(tag.createdAt), asc(tag.id));
  const byKey = new Map<string, NamedTag>();
  for (const [key, typed] of wanted) {
    const candidates = found.filter((c) => c.name.toLowerCase() === key);
    const row = candidates.find((c) => c.name === typed) ?? candidates[0];
    if (row) {
      byKey.set(key, row);
    }
  }

  const missing = [...wanted.entries()].filter(([key]) => !byKey.has(key));
  if (missing.length > 0 && mode === "require") {
    return { error: TAGS_NOT_FOUND_ERROR };
  }
  if (missing.length > 0 && mode === "create") {
    // Tags are workspace-wide and a named agent's grants are per project, so
    // an agent may attach existing tags but not make new ones.
    if (actor.agent) {
      return { error: AGENT_TAG_CREATE_ERROR };
    }
    const created = await findOrCreateTagsByNames(
      workspaceId,
      missing.map(([, name]) => name)
    );
    for (const [key, name] of missing) {
      const id = created.get(key);
      if (id) {
        byKey.set(key, { id, name });
      }
    }
  }

  const tags: NamedTag[] = [];
  for (const key of wanted.keys()) {
    const row = byKey.get(key);
    if (row) {
      tags.push(row);
    }
  }
  return { ok: true, tags };
}

// Tag ids for names, matched case-insensitively inside the workspace. The
// caller has already authorized the workspace. Missing names: an error when
// `createMissing` is false, an error for a named agent, else created.
export async function resolveTagIds(
  actor: Actor,
  workspaceId: string,
  names: string[],
  opts: { createMissing: boolean }
): Promise<{ ok: true; ids: string[] } | TaskServiceError> {
  const res = await resolveTags(
    actor,
    workspaceId,
    names,
    opts.createMissing ? "create" : "require"
  );
  return "error" in res
    ? res
    : { ok: true, ids: res.tags.map((row) => row.id) };
}

// ─── setTaskTags ──────────────────────────────────────────────────────────────

// Adds and removes tags on one task, by name. `remove` never creates and
// ignores unknown names. Each tag that actually changed gets an activity row;
// adding a tag the task already has is not a change.
export async function setTaskTags(
  actor: Actor,
  taskId: string,
  input: { add?: string[]; remove?: string[]; createMissing?: boolean }
): Promise<{ ok: true; tags: TagView[]; changed: boolean } | TaskServiceError> {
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

  // Every name is checked first, so a bad name to remove can't leave behind
  // the tags a good `add` would have created.
  if ([...(input.add ?? []), ...(input.remove ?? [])].some(isBadTagName)) {
    return { error: TAG_NAME_ERROR };
  }

  const toAdd = await resolveTags(
    actor,
    ctx.workspaceId,
    input.add ?? [],
    input.createMissing ? "create" : "require"
  );
  if ("error" in toAdd) {
    return toAdd;
  }
  const toRemove = await resolveTags(
    actor,
    ctx.workspaceId,
    input.remove ?? [],
    "ignore"
  );
  if ("error" in toRemove) {
    return toRemove;
  }

  let added: NamedTag[] = [];
  if (toAdd.tags.length > 0) {
    const inserted = await db
      .insert(taskTag)
      .values(toAdd.tags.map((row) => ({ taskId, tagId: row.id })))
      .onConflictDoNothing()
      .returning({ tagId: taskTag.tagId });
    const insertedIds = new Set(inserted.map((row) => row.tagId));
    added = toAdd.tags.filter((row) => insertedIds.has(row.id));
  }

  let removed: NamedTag[] = [];
  if (toRemove.tags.length > 0) {
    const deleted = await db
      .delete(taskTag)
      .where(
        and(
          eq(taskTag.taskId, taskId),
          inArray(
            taskTag.tagId,
            toRemove.tags.map((row) => row.id)
          )
        )
      )
      .returning({ tagId: taskTag.tagId });
    const deletedIds = new Set(deleted.map((row) => row.tagId));
    removed = toRemove.tags.filter((row) => deletedIds.has(row.id));
  }

  const changed = added.length > 0 || removed.length > 0;
  if (changed) {
    await Promise.all([
      ...added.map((row) =>
        writeActivityLog(
          taskId,
          actor.userId,
          "tag_added",
          withActorSource(actor, { tagName: row.name })
        )
      ),
      ...removed.map((row) =>
        writeActivityLog(
          taskId,
          actor.userId,
          "tag_removed",
          withActorSource(actor, { tagName: row.name })
        )
      ),
    ]);
    void refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), {
      taskId,
    });
  }

  const tags = await db
    .select({ id: tag.id, name: tag.name, color: tag.color })
    .from(taskTag)
    .innerJoin(tag, eq(taskTag.tagId, tag.id))
    .where(eq(taskTag.taskId, taskId))
    .orderBy(asc(tag.name), asc(tag.id));
  return { ok: true, tags, changed };
}
