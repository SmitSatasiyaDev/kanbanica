import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  customFieldDefinition,
  customFieldValue,
  user,
  workspaceMember,
} from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { describeCustomFieldValue } from "@/lib/custom-fields/column-display";
import { coerceMcpValue } from "@/lib/custom-fields/mcp-values";
import { validateCustomFieldValue } from "@/lib/custom-fields/validation";
import { db } from "@/lib/db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";
import { READ_ONLY_ERROR, withActorSource } from "@/lib/services/actor";
import {
  deniedError,
  isDenied,
  resolveListContext,
} from "@/lib/services/resource-context";
import type { TaskContext } from "@/lib/services/task-context";
import {
  resolveTaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import type { TaskServiceError } from "@/lib/services/task-service";
import { authorizeWithGate } from "@/lib/services/workspace-gate";

// Custom field values, shared by the web actions and the MCP tools. The web
// calls with `coerce: false`: ids and raw values, exactly the rules and the
// database reads it had before this service existed. MCP calls with
// `coerce: true`: a field is an id or a slug, a value is what a person would
// write (an option label, a day, "me").

export const SLUG_AMBIGUOUS_ERROR =
  "Two fields here use that slug. Pass the field id from list_custom_fields.";
export const DUPLICATE_FIELD_ERROR =
  "Each custom field can be given only once.";
export const FIELD_REQUIRED_CODE = "FIELD_REQUIRED";
export const INVALID_FIELD_VALUE_CODE = "INVALID_FIELD_VALUE";

const FIELD_NOT_FOUND_ERROR = "Field not found";
const FIELD_ARCHIVED_ERROR = "This field is archived";
const TOO_MANY_FIELDS_ERROR = "Pass at most 50 custom fields.";
const MAX_CREATE_FIELDS = 50;

type FieldRow = typeof customFieldDefinition.$inferSelect;
type FieldType = FieldRow["type"];

// ─── Types ────────────────────────────────────────────────────────────────────

// One custom field value a caller gives on create. `field` is the definition's
// id or its slug.
export type CustomFieldInput = { field: string; value: unknown };

// A value that passed validation, keyed by the resolved definition id.
export type ValidatedFieldValue = { fieldId: string; value: unknown };

export type CustomFieldView = {
  id: string;
  slug: string;
  name: string;
  type: FieldType;
  required: boolean;
  description: string | null;
  options?: { id: string; label: string }[];
  min?: number;
  max?: number;
};

export type TaskCustomFieldView = {
  id: string;
  slug: string;
  name: string;
  type: FieldType;
  value: unknown;
  display: string;
};

type ValueError = { error: string; code?: string };

// ─── Definitions: which fields apply ─────────────────────────────────────────

// Single source of truth for "which definitions apply here": a union across
// scopes, not an override chain. List-scoped, this-space-scoped (list null) and
// workspace-wide (both null). No auth: callers check permission first.
export async function queryFieldDefinitions(
  workspaceId: string,
  spaceId: string | null,
  listId: string | null,
  includeArchived = false
): Promise<FieldRow[]> {
  const scopeOr = [];
  if (listId) {
    scopeOr.push(eq(customFieldDefinition.listId, listId));
  }
  if (spaceId) {
    scopeOr.push(
      and(
        isNull(customFieldDefinition.listId),
        eq(customFieldDefinition.spaceId, spaceId)
      )
    );
  }
  scopeOr.push(
    and(
      isNull(customFieldDefinition.listId),
      isNull(customFieldDefinition.spaceId)
    )
  );

  const conditions = [
    eq(customFieldDefinition.workspaceId, workspaceId),
    or(...scopeOr),
  ];
  if (!includeArchived) {
    conditions.push(eq(customFieldDefinition.isArchived, false));
  }

  return db
    .select()
    .from(customFieldDefinition)
    .where(and(...conditions))
    .orderBy(asc(customFieldDefinition.orderIndex));
}

// The one place that decides what a slug means among definitions that already
// apply here: one active match wins, two are ambiguous, and an archived match
// is only used when no active field has that slug (so it can be refused as
// archived rather than reported as missing).
function pickBySlug(
  rows: FieldRow[],
  ref: string
): { field: FieldRow } | { error: string } {
  const slug = ref.trim().toLowerCase();
  const matches = rows.filter((row) => row.slug === slug);
  const active = matches.filter((row) => !row.isArchived);
  if (active.length > 1) {
    return { error: SLUG_AMBIGUOUS_ERROR };
  }
  const found = active[0] ?? matches[0];
  return found ? { field: found } : { error: FIELD_NOT_FOUND_ERROR };
}

// The field must live in the task's workspace and apply to the task's real
// project and list (same scope union as queryFieldDefinitions). The id is read
// first, with the one select the web has always run. Only a caller that passes
// `bySlug` gets a second select when no id matched.
async function findApplicableField(
  ctx: Pick<TaskContext, "workspaceId" | "spaceId" | "listId">,
  ref: string,
  bySlug: boolean
): Promise<{ field: FieldRow } | { error: string }> {
  const [byId] = await db
    .select()
    .from(customFieldDefinition)
    .where(
      and(
        eq(customFieldDefinition.id, ref),
        eq(customFieldDefinition.workspaceId, ctx.workspaceId)
      )
    )
    .limit(1);
  if (byId) {
    const spaceApplies = byId.spaceId === null || byId.spaceId === ctx.spaceId;
    const listApplies = byId.listId === null || byId.listId === ctx.listId;
    if (spaceApplies && listApplies) {
      return { field: byId };
    }
  }
  if (!bySlug) {
    return { error: FIELD_NOT_FOUND_ERROR };
  }

  const rows = await db
    .select()
    .from(customFieldDefinition)
    .where(
      and(
        eq(customFieldDefinition.workspaceId, ctx.workspaceId),
        eq(customFieldDefinition.slug, ref.trim().toLowerCase()),
        or(
          isNull(customFieldDefinition.spaceId),
          eq(customFieldDefinition.spaceId, ctx.spaceId)
        ),
        ctx.listId
          ? or(
              isNull(customFieldDefinition.listId),
              eq(customFieldDefinition.listId, ctx.listId)
            )
          : isNull(customFieldDefinition.listId)
      )
    )
    .orderBy(asc(customFieldDefinition.orderIndex));
  return pickBySlug(rows, ref);
}

// ─── Views ────────────────────────────────────────────────────────────────────

function fieldView(row: FieldRow): CustomFieldView {
  const view: CustomFieldView = {
    id: row.id,
    slug: row.slug,
    name: row.name,
    type: row.type,
    required: row.required,
    description: row.description,
  };
  if (row.type === "SINGLE_SELECT" || row.type === "MULTI_SELECT") {
    view.options = (row.config.options ?? []).map(({ id, label }) => ({
      id,
      label,
    }));
  }
  if (row.type === "NUMBER") {
    if (row.config.min !== undefined) {
      view.min = row.config.min;
    }
    if (row.config.max !== undefined) {
      view.max = row.config.max;
    }
  }
  return view;
}

// A stored DATE is an ISO instant. MCP readers see the day.
function dayOf(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function outputValue(row: FieldRow, value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  return row.type === "DATE" ? (dayOf(value) ?? value) : value;
}

type Person = { userId: string; name: string | null; email: string | null };

// Names for PERSON values: active members of the workspace only, in one select.
async function loadPeople(
  workspaceId: string,
  userIds: string[]
): Promise<Person[]> {
  if (userIds.length === 0) {
    return [];
  }
  return db
    .select({ userId: user.id, name: user.name, email: user.email })
    .from(user)
    .innerJoin(workspaceMember, eq(workspaceMember.userId, user.id))
    .where(
      and(
        eq(workspaceMember.workspaceId, workspaceId),
        eq(workspaceMember.status, "ACTIVE"),
        inArray(user.id, userIds)
      )
    );
}

function personIdOf(row: FieldRow, value: unknown): string | null {
  return row.type === "PERSON" && typeof value === "string" ? value : null;
}

// `describeCustomFieldValue` semantics (labels, a person's name, Yes/No), with
// the day written out for DATE instead of a locale date.
function displayText(row: FieldRow, value: unknown, people: Person[]): string {
  if (row.type === "DATE") {
    return dayOf(value) ?? "";
  }
  return describeCustomFieldValue(row, value, people);
}

// ─── listApplicableFields ─────────────────────────────────────────────────────

// The fields a card can carry at a location: a list, or the list of a task. View
// access is enough. Archived fields are left out. Ordered by orderIndex.
export async function listApplicableFields(
  actor: Actor,
  where: { listId: string } | { taskId: string }
): Promise<{ ok: true; fields: CustomFieldView[] } | TaskServiceError> {
  if ("listId" in where) {
    const authz = await authorizeWithGate(
      actor,
      await resolveListContext(where.listId),
      "view"
    );
    if (isDenied(authz)) {
      return deniedError(authz, {
        notFound: "List not found",
        forbidden: "Forbidden",
      });
    }
    const rows = await queryFieldDefinitions(
      authz.ctx.workspaceId,
      authz.ctx.spaceId,
      authz.ctx.listId
    );
    return { ok: true, fields: rows.map(fieldView) };
  }

  const authz = await authorizeWithGate(
    actor,
    await resolveTaskContext(where.taskId, actor),
    "view"
  );
  if (isDenied(authz)) {
    return deniedError(authz, {
      notFound: "Task not found",
      forbidden: "Forbidden",
    });
  }
  const rows = await queryFieldDefinitions(
    authz.ctx.workspaceId,
    authz.ctx.spaceId,
    authz.ctx.listId
  );
  return { ok: true, fields: rows.map(fieldView) };
}

// ─── Writes ───────────────────────────────────────────────────────────────────

// Read-only check, the task's real location, then Edit on it. A gate or access
// failure on a task the actor cannot reach answers "Task not found".
async function editableTask(
  actor: Actor,
  taskId: string
): Promise<{ ctx: TaskContext } | TaskServiceError> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const authz = await authorizeWithGate(
    actor,
    await resolveTaskContext(taskId, actor),
    "edit"
  );
  if (isDenied(authz)) {
    return deniedError(authz, {
      notFound: "Task not found",
      forbidden: "Forbidden",
    });
  }
  return { ctx: authz.ctx };
}

// The web's refresh target is the project's custom fields settings page, as it
// has always been. MCP refreshes the list page like the other task writes.
function refreshValue(ctx: TaskContext, coerce: boolean) {
  void refreshWorkspace(
    ctx.workspaceId,
    coerce
      ? taskRevalidatePaths(ctx)
      : [`/${ctx.workspaceId}/${ctx.spaceId}/settings/custom-fields`],
    { taskId: ctx.taskId }
  );
}

async function clearValue(
  actor: Actor,
  ctx: TaskContext,
  field: FieldRow,
  coerce: boolean
): Promise<{ ok: true; changed: boolean } | ValueError> {
  if (field.required) {
    return {
      error: `${field.name} is required and cannot be cleared`,
      code: FIELD_REQUIRED_CODE,
    };
  }

  const target = and(
    eq(customFieldValue.taskId, ctx.taskId),
    eq(customFieldValue.fieldId, field.id)
  );
  // The web always logs a clear, as before. MCP learns from RETURNING whether a
  // row was there, so clearing an empty field changes and logs nothing.
  let changed = true;
  if (coerce) {
    const removed = await db
      .delete(customFieldValue)
      .where(target)
      .returning({ id: customFieldValue.id });
    changed = removed.length > 0;
  } else {
    await db.delete(customFieldValue).where(target);
  }

  if (changed) {
    await writeActivityLog(
      ctx.taskId,
      actor.userId,
      "custom_field_value_cleared",
      withActorSource(actor, { fieldId: field.id, fieldName: field.name })
    );
    refreshValue(ctx, coerce);
  }
  return { ok: true, changed };
}

// Sets one value. With `coerce` the field is an id or a slug and the value is
// coerced (labels, YYYY-MM-DD, "me"); null or undefined clears it. Without it
// the field is an id and the value goes straight to the validator, as the web
// has always done (null on a required field is "<name> is required", and null
// on an optional one is stored as null).
//
// `coerce` defaults to true for an MCP actor and false for a web actor.
export async function setCustomFieldValue(
  actor: Actor,
  taskId: string,
  fieldRef: string,
  value: unknown,
  opts?: { coerce: boolean }
): Promise<
  | {
      ok: true;
      field: CustomFieldView;
      value: unknown;
      display: string;
      changed: boolean;
    }
  | ValueError
> {
  const coerce = opts?.coerce ?? actor.source === "mcp";

  const located = await editableTask(actor, taskId);
  if ("error" in located) {
    return located;
  }
  const { ctx } = located;

  const found = await findApplicableField(ctx, fieldRef, coerce);
  if ("error" in found) {
    return found;
  }
  const { field } = found;
  if (field.isArchived) {
    return { error: FIELD_ARCHIVED_ERROR };
  }

  const isEmpty = value === null || value === undefined;
  if (isEmpty && coerce) {
    const cleared = await clearValue(actor, ctx, field, true);
    if ("error" in cleared) {
      return cleared;
    }
    return {
      ok: true,
      field: fieldView(field),
      value: null,
      display: "",
      changed: cleared.changed,
    };
  }
  if (isEmpty && field.required) {
    return { error: `${field.name} is required` };
  }

  let input = value;
  if (coerce) {
    const coerced = coerceMcpValue(field, value, actor.userId);
    if ("error" in coerced) {
      return { error: coerced.error, code: INVALID_FIELD_VALUE_CODE };
    }
    input = coerced.value;
  }

  const result = await validateCustomFieldValue(field, ctx.workspaceId, input);
  if ("error" in result) {
    return { error: result.error, code: INVALID_FIELD_VALUE_CODE };
  }

  let changed = true;
  if (coerce) {
    // One statement decides "changed": the update only applies, and only
    // returns a row, when the stored value differs from the new one.
    const written = await db
      .insert(customFieldValue)
      .values({ taskId: ctx.taskId, fieldId: field.id, value: result.value })
      .onConflictDoUpdate({
        target: [customFieldValue.taskId, customFieldValue.fieldId],
        set: { value: result.value, updatedAt: new Date() },
        setWhere: sql`${customFieldValue.value} is distinct from excluded.value`,
      })
      .returning({ id: customFieldValue.id });
    changed = written.length > 0;
  } else {
    await db
      .insert(customFieldValue)
      .values({ taskId: ctx.taskId, fieldId: field.id, value: result.value })
      .onConflictDoUpdate({
        target: [customFieldValue.taskId, customFieldValue.fieldId],
        set: { value: result.value, updatedAt: new Date() },
      });
  }

  if (changed) {
    await writeActivityLog(
      ctx.taskId,
      actor.userId,
      "custom_field_value_set",
      withActorSource(actor, { fieldId: field.id, fieldName: field.name })
    );
    refreshValue(ctx, coerce);
  }

  const personId = personIdOf(field, result.value);
  const people = personId ? await loadPeople(ctx.workspaceId, [personId]) : [];
  return {
    ok: true,
    field: fieldView(field),
    value: outputValue(field, result.value),
    display: displayText(field, result.value, people),
    changed,
  };
}

// Clears one value. A required field can't be cleared. `coerce` as in
// setCustomFieldValue: it turns on slug lookup, the archived check and the
// `changed` answer from RETURNING.
export async function deleteCustomFieldValue(
  actor: Actor,
  taskId: string,
  fieldRef: string,
  opts?: { coerce: boolean }
): Promise<{ ok: true; changed: boolean } | ValueError> {
  const coerce = opts?.coerce ?? actor.source === "mcp";

  const located = await editableTask(actor, taskId);
  if ("error" in located) {
    return located;
  }
  const { ctx } = located;

  const found = await findApplicableField(ctx, fieldRef, coerce);
  if ("error" in found) {
    return found;
  }
  if (coerce && found.field.isArchived) {
    return { error: FIELD_ARCHIVED_ERROR };
  }
  return clearValue(actor, ctx, found.field, coerce);
}

// ─── Create-time values ───────────────────────────────────────────────────────

// Resolves and validates the custom field values of a new card against the
// fields that apply at its location. Called by createTask and createSubtask
// before the transaction opens, so a bad value writes nothing. A null value
// means nothing at create and is skipped. At most 50 entries. Required fields
// are not enforced here, and enforcement is create-time only: a card template
// can require a field (Ruling 16), and a card whose type is changed later is not
// checked again. No activity row is written for these values.
export async function prepareCustomFieldValues(
  actor: Actor,
  where: { workspaceId: string; spaceId: string; listId: string | null },
  input: CustomFieldInput[]
): Promise<{ ok: true; values: ValidatedFieldValue[] } | ValueError> {
  if (input.length === 0) {
    return { ok: true, values: [] };
  }
  if (input.length > MAX_CREATE_FIELDS) {
    return { error: TOO_MANY_FIELDS_ERROR };
  }

  const rows = await queryFieldDefinitions(
    where.workspaceId,
    where.spaceId,
    where.listId,
    true
  );

  // Resolve every reference first: a field named twice (by id and by slug, or
  // twice by either) would hit the unique (task, field) index at insert.
  const resolved: { field: FieldRow; value: unknown }[] = [];
  const seen = new Set<string>();
  for (const entry of input) {
    const byId = rows.find((row) => row.id === entry.field);
    const found = byId ? { field: byId } : pickBySlug(rows, entry.field);
    if ("error" in found) {
      return { error: found.error };
    }
    if (found.field.isArchived) {
      return { error: FIELD_ARCHIVED_ERROR };
    }
    if (seen.has(found.field.id)) {
      return { error: DUPLICATE_FIELD_ERROR };
    }
    seen.add(found.field.id);
    if (entry.value !== null && entry.value !== undefined) {
      resolved.push({ field: found.field, value: entry.value });
    }
  }

  // Every value is coerced and validated before anything is returned, and the
  // first failure in the caller's order is the one reported. Only an MCP actor
  // writes labels, YYYY-MM-DD and "me"; the web create modal sends ids and ISO
  // instants, which go to the validator as they are (as setCustomFieldValue
  // does for a web actor).
  const coercedValues: { field: FieldRow; value: unknown }[] = [];
  for (const { field, value } of resolved) {
    if (actor.source !== "mcp") {
      coercedValues.push({ field, value });
      continue;
    }
    const coerced = coerceMcpValue(field, value, actor.userId);
    if ("error" in coerced) {
      return { error: coerced.error, code: INVALID_FIELD_VALUE_CODE };
    }
    coercedValues.push({ field, value: coerced.value });
  }
  const results = await Promise.all(
    coercedValues.map(({ field, value }) =>
      validateCustomFieldValue(field, where.workspaceId, value)
    )
  );
  const values: ValidatedFieldValue[] = [];
  for (const [index, result] of results.entries()) {
    if ("error" in result) {
      return { error: result.error, code: INVALID_FIELD_VALUE_CODE };
    }
    values.push({
      fieldId: coercedValues[index].field.id,
      value: result.value,
    });
  }
  return { ok: true, values };
}

// Stores validated values for a task created in this transaction. Runs after the
// task row and its tags, on the same transaction handle.
export async function insertCustomFieldValues(
  tx: Pick<typeof db, "insert">,
  taskId: string,
  values: ValidatedFieldValue[]
): Promise<void> {
  if (values.length === 0) {
    return;
  }
  await tx.insert(customFieldValue).values(
    values.map((entry) => ({
      id: createId(),
      taskId,
      fieldId: entry.fieldId,
      value: entry.value,
    }))
  );
}

// ─── Read ─────────────────────────────────────────────────────────────────────

// The id, slug and name of fields by id, archived fields left out, and only
// fields of this workspace: an id from another workspace gives nothing. No
// access check: the caller got the workspace from an access check it already
// passed (listCardTemplates) and the ids from that workspace's template rows.
export async function fieldRefsById(
  workspaceId: string,
  ids: string[]
): Promise<Map<string, { id: string; slug: string; name: string }>> {
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      id: customFieldDefinition.id,
      slug: customFieldDefinition.slug,
      name: customFieldDefinition.name,
    })
    .from(customFieldDefinition)
    .where(
      and(
        eq(customFieldDefinition.workspaceId, workspaceId),
        inArray(customFieldDefinition.id, ids),
        eq(customFieldDefinition.isArchived, false)
      )
    );
  return new Map(rows.map((row) => [row.id, row]));
}

// The fields that apply to a task, each with its stored value (or the field's
// default when none is stored; null when neither) and a display text. DATE is a
// YYYY-MM-DD day. The caller has already authorized the task. Three selects at
// most: definitions, values, and one user select only when a PERSON value is set.
export async function loadTaskCustomFields(
  _actor: Actor,
  ctx: TaskContext
): Promise<TaskCustomFieldView[]> {
  const rows = await queryFieldDefinitions(
    ctx.workspaceId,
    ctx.spaceId,
    ctx.listId
  );
  if (rows.length === 0) {
    return [];
  }

  const stored = await db
    .select({
      fieldId: customFieldValue.fieldId,
      value: customFieldValue.value,
    })
    .from(customFieldValue)
    .where(
      and(
        eq(customFieldValue.taskId, ctx.taskId),
        inArray(
          customFieldValue.fieldId,
          rows.map((row) => row.id)
        )
      )
    );
  const byField = new Map(stored.map((entry) => [entry.fieldId, entry.value]));

  // A stored row wins even when its value is null (the web stores a cleared
  // optional field that way); the default only fills a field with no row.
  const withValues = rows.map((row) => ({
    row,
    value: byField.has(row.id)
      ? (byField.get(row.id) ?? null)
      : (row.defaultValue ?? null),
  }));
  const personIds = [
    ...new Set(
      withValues.flatMap(({ row, value }) => {
        const id = personIdOf(row, value);
        return id ? [id] : [];
      })
    ),
  ];
  const people = await loadPeople(ctx.workspaceId, personIds);

  return withValues.map(({ row, value }) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    type: row.type,
    value: outputValue(row, value),
    display: displayText(row, value, people),
  }));
}
