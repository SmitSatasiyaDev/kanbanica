import { type AnyColumn, and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { list, task } from "@/db/schema";
import { db } from "@/lib/db";
import { epicIsVisibleSql } from "@/lib/services/epic-service";
import { effectiveTaskSpaceId } from "@/lib/services/task-context";
import { notDeleted } from "@/lib/task-visibility";

// Activity rows for links, dependencies and duplicates carry the other task's
// title (and, for links and duplicates, its number) in their meta. Since 0.12.0
// the write side leaves them out when the other task is in a different project
// (marked_duplicate since 0.14.0), but rows written before that still hold
// them, and the other project may be one the viewer can't open. Every reader
// of activity rows runs them through this first.

// The meta keys that name the other task, per event family, and the key that
// holds its id. `prefix` matches every event type that starts with it, unless
// `exact` is set: then it is the whole event type.
type Family = {
  prefix: string;
  exact?: true;
  idKey: string;
  nameKeys: readonly string[];
};

const FAMILIES: readonly Family[] = [
  {
    prefix: "link_",
    idKey: "targetTaskId",
    nameKeys: ["target_title", "target_number"],
  },
  {
    prefix: "dependency_",
    idKey: "dependsOnTaskId",
    nameKeys: ["depends_on_task_title"],
  },
  {
    prefix: "marked_duplicate",
    exact: true,
    idKey: "duplicateOfTaskId",
    nameKeys: ["target_title", "target_number"],
  },
];

/**
 * The meta text a free-text search over activity rows should match: the whole
 * meta, except that
 * - link, dependency and `marked_duplicate` events leave out the names of the
 *   other task, and
 * - an `epic_changed` event leaves out the id, title and number of each epic
 *   the viewer can't open now (`accessibleSpaceIds` are their projects; see
 *   `redactEpicActivity`, which strips the same keys from what they get back
 *   and puts "hidden" in place of the id).
 * Without this a viewer could find a row by typing the title of a task or epic
 * (or the id of an epic) in a project they can't open, even though it is
 * stripped from what they get back. `meta` is a json column, hence the jsonb
 * cast.
 */
export function searchableActivityMeta(
  meta: AnyColumn,
  eventType: AnyColumn,
  accessibleSpaceIds: readonly string[]
): SQL {
  const families = FAMILIES.map((f) =>
    f.exact ? `${f.prefix}$` : f.prefix
  ).join("|");
  const keys = [...new Set(FAMILIES.flatMap((f) => f.nameKeys))]
    .map((k) => `'${k}'`)
    .join(",");
  // For one side of an epic change: keep its id, title and number only while
  // that side's epic is one the viewer can open.
  const epicSide = (side: "from" | "to") =>
    sql`(case when ${epicIsVisibleSql(accessibleSpaceIds, sql`${meta}::jsonb->>${sql.raw(`'${side}'`)}`)} then array[]::text[] else ${sql.raw(`array['${side}','${side}_title','${side}_number']`)} end)`;
  return sql`case when ${eventType} ~ ${sql.raw(`'^(${families})'`)} then (${meta}::jsonb - ${sql.raw(`array[${keys}]::text[]`)})::text when ${eventType} = 'epic_changed' then (${meta}::jsonb - ${epicSide("from")} - ${epicSide("to")})::text else ${meta}::text end`;
}

function familyOf(eventType: string) {
  return FAMILIES.find((f) =>
    f.exact ? eventType === f.prefix : eventType.startsWith(f.prefix)
  );
}

function asMeta(meta: unknown): Record<string, unknown> | null {
  return meta && typeof meta === "object" && !Array.isArray(meta)
    ? (meta as Record<string, unknown>)
    : null;
}

function withoutNames(
  meta: Record<string, unknown>,
  nameKeys: readonly string[]
): Record<string, unknown> {
  const copy = { ...meta };
  for (const key of nameKeys) {
    delete copy[key];
  }
  return copy;
}

/**
 * Returns the rows with `target_title` / `target_number` (`link_*` and
 * `marked_duplicate` events) and `depends_on_task_title` (`dependency_*`
 * events) removed from the meta of every row whose other task the viewer can't
 * open. A task that no longer resolves
 * (purged, or in the Trash) or a row with no task id to check also loses the
 * names: failing closed is the safe side. The input rows are not changed.
 *
 * One query looks up every target on the page. `accessibleSpaceIds` is only
 * called when a row needs the check. It leaves out archived projects, so a
 * caller that reads inside one project passes it as `readerSpaceId` and a
 * target in that same project keeps its name.
 */
export async function redactHiddenActivityTargets<
  T extends { eventType: string; meta: unknown },
>(
  rows: T[],
  accessibleSpaceIds: () => Promise<readonly string[]>,
  readerSpaceId?: string
): Promise<T[]> {
  const toCheck = new Map<number, string>();
  const strip = new Set<number>();
  rows.forEach((row, index) => {
    const family = familyOf(row.eventType);
    const meta = asMeta(row.meta);
    if (!(family && meta && family.nameKeys.some((key) => key in meta))) {
      return;
    }
    const id = meta[family.idKey];
    if (typeof id === "string" && id) {
      toCheck.set(index, id);
    } else {
      strip.add(index);
    }
  });

  if (toCheck.size > 0) {
    const targetIds = [...new Set(toCheck.values())];
    const [located, accessible] = await Promise.all([
      db
        .select({ id: task.id, spaceId: effectiveTaskSpaceId })
        .from(task)
        .leftJoin(list, eq(task.listId, list.id))
        .where(and(inArray(task.id, targetIds), notDeleted())),
      accessibleSpaceIds(),
    ]);
    const open = new Set(accessible);
    if (readerSpaceId) {
      open.add(readerSpaceId);
    }
    const spaceById = new Map(located.map((t) => [t.id, t.spaceId]));
    for (const [index, id] of toCheck) {
      const spaceId = spaceById.get(id);
      if (!(spaceId && open.has(spaceId))) {
        strip.add(index);
      }
    }
  }

  if (strip.size === 0) {
    return rows;
  }
  return rows.map((row, index) => {
    const family = familyOf(row.eventType);
    const meta = asMeta(row.meta);
    if (!(strip.has(index) && family && meta)) {
      return row;
    }
    return { ...row, meta: withoutNames(meta, family.nameKeys) };
  });
}
