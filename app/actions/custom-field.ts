"use server";

import { and, count, eq, inArray, isNull, max } from "drizzle-orm";
import { headers } from "next/headers";
import {
  type CustomFieldConfig,
  customFieldDefinition,
  customFieldValue,
} from "@/db/schema";
import { auth } from "@/lib/auth";
import { validateCustomFieldValue } from "@/lib/custom-fields/validation";
import { db } from "@/lib/db";
import {
  getSpacePermission,
  getWorkspaceMembership,
  requireViewAccess,
} from "@/lib/permissions";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import { webActor } from "@/lib/services/actor";
import {
  deleteCustomFieldValue as deleteValue,
  queryFieldDefinitions,
  setCustomFieldValue as setValue,
} from "@/lib/services/custom-field-service";
import {
  resolveListContext,
  taskIdsInSpace,
} from "@/lib/services/resource-context";

export type CustomFieldRow = typeof customFieldDefinition.$inferSelect;

export type CustomFieldType =
  | "TEXT"
  | "NUMBER"
  | "CHECKBOX"
  | "SINGLE_SELECT"
  | "MULTI_SELECT"
  | "DATE"
  | "PERSON";

// ─── Permission helper ─────────────────────────────────────────────────────
// "Workspace/Space Admins" — mirrors list.ts's requireFullAccess for the
// equivalent "manage list statuses" admin action: space-scoped fields need
// full_access on that space (already folds in workspace OWNER/ADMIN); a
// workspace-wide field (no spaceId) needs true OWNER/ADMIN since there's no
// space to check permission against.
async function requireFieldAdmin(
  userId: string,
  workspaceId: string,
  spaceId: string | null
): Promise<{ error: string } | null> {
  if (spaceId) {
    const permission = await getSpacePermission(userId, workspaceId, spaceId);
    if (permission !== "full_access") {
      return { error: "You need Full Access to manage custom fields" };
    }
    return null;
  }
  const membership = await getWorkspaceMembership(userId, workspaceId);
  if (
    !membership ||
    (membership.role !== "OWNER" && membership.role !== "ADMIN")
  ) {
    return {
      error:
        "You need to be a Workspace Admin to manage workspace-wide custom fields",
    };
  }
  return null;
}

// A list id the caller sends is only usable when the list really lives in the
// project and workspace the caller names; otherwise it could scope definitions
// or reads to another tenant's list.
async function listInSpace(
  workspaceId: string,
  spaceId: string | null | undefined,
  listId: string
): Promise<boolean> {
  if (!spaceId) {
    return false;
  }
  const ctx = await resolveListContext(listId);
  return ctx?.spaceId === spaceId && ctx.workspaceId === workspaceId;
}

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function revalidate(
  workspaceId: string,
  spaceId: string | null,
  taskId?: string
) {
  void refreshWorkspace(
    workspaceId,
    spaceId
      ? [`/${workspaceId}/${spaceId}/settings/custom-fields`]
      : [`/${workspaceId}`],
    { taskId }
  );
}

// "Which definitions apply here" lives in the custom field service
// (queryFieldDefinitions): a union across scopes, not an override chain. Every
// reader below goes through it.

async function getScopeOrderIndex(
  workspaceId: string,
  spaceId: string | null,
  listId: string | null
) {
  const conditions = [eq(customFieldDefinition.workspaceId, workspaceId)];
  conditions.push(
    spaceId
      ? eq(customFieldDefinition.spaceId, spaceId)
      : isNull(customFieldDefinition.spaceId)
  );
  conditions.push(
    listId
      ? eq(customFieldDefinition.listId, listId)
      : isNull(customFieldDefinition.listId)
  );
  const [row] = await db
    .select({ maxIdx: max(customFieldDefinition.orderIndex) })
    .from(customFieldDefinition)
    .where(and(...conditions));
  return (row?.maxIdx ?? 0) + 1000;
}

// ─── Definitions: read ───────────────────────────────────────────────────────

export async function getCustomFieldDefinitions(
  workspaceId: string,
  spaceId?: string | null,
  listId?: string | null,
  opts?: { includeArchived?: boolean }
): Promise<{ fields: CustomFieldRow[] } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  if (spaceId) {
    const permErr = await requireViewAccess(
      session.user.id,
      workspaceId,
      spaceId
    );
    if (permErr) {
      return permErr;
    }
  } else {
    const membership = await getWorkspaceMembership(
      session.user.id,
      workspaceId
    );
    if (!membership) {
      return { error: "Unauthorized" };
    }
  }

  if (listId && !(await listInSpace(workspaceId, spaceId, listId))) {
    return { error: "List not found" };
  }

  const fields = await queryFieldDefinitions(
    workspaceId,
    spaceId ?? null,
    listId ?? null,
    opts?.includeArchived
  );
  return { fields };
}

// ─── Definitions: write ──────────────────────────────────────────────────────

export async function createCustomFieldDefinition(
  workspaceId: string,
  spaceId: string | null,
  listId: string | null,
  data: {
    config?: CustomFieldConfig;
    defaultValue?: unknown;
    description?: string;
    name: string;
    placeholder?: string;
    required?: boolean;
    type: CustomFieldType;
  }
): Promise<{ field: CustomFieldRow } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const permErr = await requireFieldAdmin(
    session.user.id,
    workspaceId,
    spaceId
  );
  if (permErr) {
    return permErr;
  }

  if (listId && !spaceId) {
    return { error: "A list-scoped field must specify its space" };
  }
  if (listId && !(await listInSpace(workspaceId, spaceId, listId))) {
    return { error: "List not found" };
  }

  const name = data.name.trim();
  if (!name) {
    return { error: "Field name is required" };
  }
  const slug = slugify(name);
  if (!slug) {
    return { error: "Field name must contain at least one letter or number" };
  }

  const scopeConditions = [
    eq(customFieldDefinition.workspaceId, workspaceId),
    spaceId
      ? eq(customFieldDefinition.spaceId, spaceId)
      : isNull(customFieldDefinition.spaceId),
    listId
      ? eq(customFieldDefinition.listId, listId)
      : isNull(customFieldDefinition.listId),
    eq(customFieldDefinition.slug, slug),
  ];
  const [existing] = await db
    .select({ id: customFieldDefinition.id })
    .from(customFieldDefinition)
    .where(and(...scopeConditions))
    .limit(1);
  if (existing) {
    return { error: "A field with this name already exists in this scope" };
  }

  const config = data.config ?? {};
  let defaultValue: unknown = null;
  if (data.defaultValue !== undefined && data.defaultValue !== null) {
    const result = await validateCustomFieldValue(
      { type: data.type, config },
      workspaceId,
      data.defaultValue
    );
    if ("error" in result) {
      return { error: `Default value: ${result.error}` };
    }
    defaultValue = result.value;
  }

  const orderIndex = await getScopeOrderIndex(workspaceId, spaceId, listId);

  const [field] = await db
    .insert(customFieldDefinition)
    .values({
      workspaceId,
      spaceId,
      listId,
      name,
      slug,
      description: data.description?.trim() || null,
      placeholder: data.placeholder?.trim() || null,
      type: data.type,
      config,
      defaultValue,
      required: data.required ?? false,
      orderIndex,
    })
    .returning();

  revalidate(workspaceId, spaceId);
  return { field };
}

export async function updateCustomFieldDefinition(
  workspaceId: string,
  fieldId: string,
  data: {
    config?: CustomFieldConfig;
    defaultValue?: unknown;
    description?: string | null;
    name?: string;
    placeholder?: string | null;
    required?: boolean;
  }
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const [field] = await db
    .select()
    .from(customFieldDefinition)
    .where(
      and(
        eq(customFieldDefinition.id, fieldId),
        eq(customFieldDefinition.workspaceId, workspaceId)
      )
    )
    .limit(1);
  if (!field) {
    return { error: "Field not found" };
  }

  const permErr = await requireFieldAdmin(
    session.user.id,
    workspaceId,
    field.spaceId
  );
  if (permErr) {
    return permErr;
  }

  const updates: Partial<typeof customFieldDefinition.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (data.name !== undefined) {
    const name = data.name.trim();
    if (!name) {
      return { error: "Field name is required" };
    }
    const slug = slugify(name);
    if (!slug) {
      return { error: "Field name must contain at least one letter or number" };
    }
    const [dup] = await db
      .select({ id: customFieldDefinition.id })
      .from(customFieldDefinition)
      .where(
        and(
          eq(customFieldDefinition.workspaceId, workspaceId),
          field.spaceId
            ? eq(customFieldDefinition.spaceId, field.spaceId)
            : isNull(customFieldDefinition.spaceId),
          field.listId
            ? eq(customFieldDefinition.listId, field.listId)
            : isNull(customFieldDefinition.listId),
          eq(customFieldDefinition.slug, slug)
        )
      )
      .limit(1);
    if (dup && dup.id !== fieldId) {
      return { error: "A field with this name already exists in this scope" };
    }
    updates.name = name;
    updates.slug = slug;
  }
  if (data.description !== undefined) {
    updates.description = data.description;
  }
  if (data.placeholder !== undefined) {
    updates.placeholder = data.placeholder;
  }
  if (data.config !== undefined) {
    updates.config = data.config;
  }
  if (data.required !== undefined) {
    updates.required = data.required;
  }
  if (data.defaultValue !== undefined) {
    if (data.defaultValue === null) {
      updates.defaultValue = null;
    } else {
      const config = data.config ?? field.config;
      const result = await validateCustomFieldValue(
        { type: field.type, config },
        workspaceId,
        data.defaultValue
      );
      if ("error" in result) {
        return { error: `Default value: ${result.error}` };
      }
      updates.defaultValue = result.value;
    }
  }

  await db
    .update(customFieldDefinition)
    .set(updates)
    .where(eq(customFieldDefinition.id, fieldId));
  revalidate(workspaceId, field.spaceId);
  return { ok: true };
}

async function setArchived(
  workspaceId: string,
  fieldId: string,
  isArchived: boolean
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const [field] = await db
    .select({ spaceId: customFieldDefinition.spaceId })
    .from(customFieldDefinition)
    .where(
      and(
        eq(customFieldDefinition.id, fieldId),
        eq(customFieldDefinition.workspaceId, workspaceId)
      )
    )
    .limit(1);
  if (!field) {
    return { error: "Field not found" };
  }

  const permErr = await requireFieldAdmin(
    session.user.id,
    workspaceId,
    field.spaceId
  );
  if (permErr) {
    return permErr;
  }

  await db
    .update(customFieldDefinition)
    .set({
      isArchived,
      archivedAt: isArchived ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(customFieldDefinition.id, fieldId));

  revalidate(workspaceId, field.spaceId);
  return { ok: true as const };
}

// Archive hides a field while keeping its stored values — the reversible,
// default removal path. deleteCustomFieldDefinition (below) is the separate,
// permanent path for when a field truly needs to go.
export async function archiveCustomFieldDefinition(
  workspaceId: string,
  fieldId: string
): Promise<{ ok: true } | { error: string }> {
  return setArchived(workspaceId, fieldId, true);
}

export async function unarchiveCustomFieldDefinition(
  workspaceId: string,
  fieldId: string
): Promise<{ ok: true } | { error: string }> {
  return setArchived(workspaceId, fieldId, false);
}

// How many tasks currently hold a value for this field — i.e. exactly what
// deleteCustomFieldDefinition below would destroy. Read by the delete
// confirmation dialog so the blast radius is stated before it happens.
export async function getCustomFieldValueCount(
  workspaceId: string,
  fieldId: string
): Promise<{ count: number } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const [field] = await db
    .select({ spaceId: customFieldDefinition.spaceId })
    .from(customFieldDefinition)
    .where(
      and(
        eq(customFieldDefinition.id, fieldId),
        eq(customFieldDefinition.workspaceId, workspaceId)
      )
    )
    .limit(1);
  if (!field) {
    return { error: "Field not found" };
  }

  const permErr = await requireFieldAdmin(
    session.user.id,
    workspaceId,
    field.spaceId
  );
  if (permErr) {
    return permErr;
  }

  const [row] = await db
    .select({ value: count() })
    .from(customFieldValue)
    .where(eq(customFieldValue.fieldId, fieldId));

  return { count: row?.value ?? 0 };
}

// Permanent removal, unlike archive above. customFieldValue.fieldId is
// declared `onDelete: "cascade"` (db/schema/custom-field.ts), so deleting the
// definition row here also removes every stored value for it — no separate
// cleanup query needed.
export async function deleteCustomFieldDefinition(
  workspaceId: string,
  fieldId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const [field] = await db
    .select({ spaceId: customFieldDefinition.spaceId })
    .from(customFieldDefinition)
    .where(
      and(
        eq(customFieldDefinition.id, fieldId),
        eq(customFieldDefinition.workspaceId, workspaceId)
      )
    )
    .limit(1);
  if (!field) {
    return { error: "Field not found" };
  }

  const permErr = await requireFieldAdmin(
    session.user.id,
    workspaceId,
    field.spaceId
  );
  if (permErr) {
    return permErr;
  }

  await db
    .delete(customFieldDefinition)
    .where(eq(customFieldDefinition.id, fieldId));

  revalidate(workspaceId, field.spaceId);
  return { ok: true as const };
}

// Mirrors reorderListStatuses (app/actions/list.ts) exactly.
export async function reorderCustomFieldDefinitions(
  workspaceId: string,
  spaceId: string | null,
  orderedIds: string[]
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const permErr = await requireFieldAdmin(
    session.user.id,
    workspaceId,
    spaceId
  );
  if (permErr) {
    return permErr;
  }

  await db.transaction(async (tx) => {
    await Promise.all(
      orderedIds.map((id, i) =>
        tx
          .update(customFieldDefinition)
          .set({ orderIndex: (i + 1) * 1000, updatedAt: new Date() })
          .where(
            and(
              eq(customFieldDefinition.id, id),
              eq(customFieldDefinition.workspaceId, workspaceId),
              spaceId
                ? eq(customFieldDefinition.spaceId, spaceId)
                : isNull(customFieldDefinition.spaceId)
            )
          )
      )
    );
  });

  revalidate(workspaceId, spaceId);
  return { ok: true };
}

// ─── Values ───────────────────────────────────────────────────────────────
// The primary read entry point for consumers (future List/Board/task-detail
// loaders): exactly 2 queries total regardless of how many tasks are passed
// — one for the applicable definitions, one batched value query — merged
// into a per-task map, falling back to each field's defaultValue.

export async function getCustomFieldsForTasks(
  workspaceId: string,
  spaceId: string,
  listId: string | null,
  taskIds: string[]
): Promise<
  | {
      fields: CustomFieldRow[];
      valuesByTask: Record<string, Record<string, unknown>>;
    }
  | { error: string }
> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const permErr = await requireViewAccess(
    session.user.id,
    workspaceId,
    spaceId
  );
  if (permErr) {
    return permErr;
  }

  if (listId && !(await listInSpace(workspaceId, spaceId, listId))) {
    return { error: "Forbidden" };
  }

  const fields = await queryFieldDefinitions(workspaceId, spaceId, listId);

  // Only tasks that really live in this project get values; ids from other
  // projects or workspaces are dropped.
  const allowed = await taskIdsInSpace(taskIds, spaceId);

  const valuesByTask: Record<string, Record<string, unknown>> = {};
  for (const taskId of allowed) {
    valuesByTask[taskId] = Object.fromEntries(
      fields.map((f) => [f.id, f.defaultValue ?? null])
    );
  }

  if (allowed.length > 0 && fields.length > 0) {
    const rows = await db
      .select({
        taskId: customFieldValue.taskId,
        fieldId: customFieldValue.fieldId,
        value: customFieldValue.value,
      })
      .from(customFieldValue)
      .where(
        and(
          inArray(customFieldValue.taskId, allowed),
          inArray(
            customFieldValue.fieldId,
            fields.map((f) => f.id)
          )
        )
      );
    for (const row of rows) {
      valuesByTask[row.taskId] ??= {};
      valuesByTask[row.taskId][row.fieldId] = row.value;
    }
  }

  return { fields, valuesByTask };
}

// The value actions are thin wrappers over the custom field service (the same
// code the MCP tools call). The web passes a field id and the raw value, so
// `coerce` is false. The workspace / space ids are kept for API compatibility
// but ignored: the task row decides where the value lives.
export async function setCustomFieldValue(
  _workspaceId: string,
  _spaceId: string,
  taskId: string,
  fieldId: string,
  value: unknown
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const res = await setValue(webActor(session), taskId, fieldId, value, {
    coerce: false,
  });
  return "error" in res ? { error: res.error } : { ok: true };
}

export async function deleteCustomFieldValue(
  _workspaceId: string,
  _spaceId: string,
  taskId: string,
  fieldId: string
): Promise<{ ok: true } | { error: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return { error: "Unauthorized" };
  }

  const res = await deleteValue(webActor(session), taskId, fieldId, {
    coerce: false,
  });
  return "error" in res ? { error: res.error } : { ok: true };
}
