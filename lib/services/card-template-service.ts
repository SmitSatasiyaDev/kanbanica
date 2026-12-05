import { createId } from "@paralleldrive/cuid2";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { customFieldDefinition, taskTemplate } from "@/db/schema";
import type { CardTemplateView, TemplateMissing } from "@/lib/card-templates";
import {
  CUSTOM_FIELD_KEY_PREFIX,
  cleanTemplateBody,
  headingTexts,
  isEmptyDoc,
  MAX_REQUIRED_SECTIONS,
  missingRequirements,
  REQUIRED_FIELD_KEYS,
  SECTION_NAME_MAX,
  TEMPLATE_BODY_MAX_JSON,
  TEMPLATE_NAME_MAX,
  TEMPLATE_REQUIREMENTS_CODE,
  TEMPLATE_REQUIREMENTS_ERROR,
} from "@/lib/card-templates";
import { db } from "@/lib/db";
import { headingKey, normalizeHeading } from "@/lib/description-sections";
import { validateTiptapDoc } from "@/lib/mcp/tiptap-validate";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";
import {
  actorCheckSpaceAccess,
  actorWorkspaceRole,
} from "@/lib/services/actor-access";
import type { ValidatedFieldValue } from "@/lib/services/custom-field-service";
import { resolveSpaceContext } from "@/lib/services/resource-context";
import type {
  TaskPriority,
  TaskServiceError,
} from "@/lib/services/task-service";
import { actorCanUseWorkspace } from "@/lib/services/workspace-gate";
import type { TaskType } from "@/lib/task-types";
import { INVALID_TYPE_ERROR, isTaskType } from "@/lib/task-types";

export type { CardTemplateView, TemplateMissing };
export { TEMPLATE_REQUIREMENTS_CODE, TEMPLATE_REQUIREMENTS_ERROR };

export const TEMPLATE_NAME_ERROR = `Template names are 1 to ${TEMPLATE_NAME_MAX} characters.`;
export const TEMPLATE_SECTIONS_ERROR = `Required sections are 1 to ${SECTION_NAME_MAX} characters each, at most ${MAX_REQUIRED_SECTIONS}.`;
export const TEMPLATE_SECTION_HEADING_ERROR =
  "Every required section needs a heading with that text in the template.";
export const TEMPLATE_FIELD_ERROR = "Unknown required field.";
export const TEMPLATE_CUSTOM_FIELD_ERROR =
  "That custom field doesn't apply here.";
export const TEMPLATE_BODY_ERROR = "The template body is not valid.";
export const TEMPLATE_NOT_FOUND_ERROR = "Template not found";
const PROJECT_NOT_FOUND_ERROR = "Project not found";
const WORKSPACE_NOT_FOUND_ERROR = "Workspace not found";
const FORBIDDEN_ERROR = "Forbidden";

// Custom field requirements a template may hold, besides the built-in keys.
const MAX_CUSTOM_FIELD_REQUIREMENTS = 50;

export type TemplateCheckInput = {
  workspaceId: string;
  spaceId: string;
  type: TaskType;
  description: unknown;
  priority: TaskPriority;
  dueDateEnd: string | null;
  assigneeIds: string[];
  tagIds: string[];
  fieldValues: ValidatedFieldValue[];
};

type FieldDef = {
  id: string;
  spaceId: string | null;
  listId: string | null;
  isArchived: boolean;
};

// A field a template at `scopeSpaceId` (null = workspace-wide) can require: not
// archived, not list-scoped, and either workspace-wide or of that project.
function fieldApplies(def: FieldDef, scopeSpaceId: string | null): boolean {
  return (
    !def.isArchived &&
    def.listId === null &&
    (def.spaceId === null || def.spaceId === scopeSpaceId)
  );
}

function customFieldIds(requiredFields: string[]): string[] {
  return requiredFields
    .filter((key) => key.startsWith(CUSTOM_FIELD_KEY_PREFIX))
    .map((key) => key.slice(CUSTOM_FIELD_KEY_PREFIX.length));
}

const hasValue = (value: unknown) => value !== null && value !== undefined;

type LoadedFieldDef = FieldDef & {
  name: string;
  defaultValue: unknown;
};

// The definitions among `ids` that belong to the workspace (one select).
// Whether each one applies is the caller's call (`fieldApplies`).
function loadFieldDefs(
  workspaceId: string,
  ids: string[]
): Promise<LoadedFieldDef[]> {
  return db
    .select({
      id: customFieldDefinition.id,
      name: customFieldDefinition.name,
      defaultValue: customFieldDefinition.defaultValue,
      spaceId: customFieldDefinition.spaceId,
      listId: customFieldDefinition.listId,
      isArchived: customFieldDefinition.isArchived,
    })
    .from(customFieldDefinition)
    .where(
      and(
        eq(customFieldDefinition.workspaceId, workspaceId),
        inArray(customFieldDefinition.id, ids)
      )
    );
}

// ─── applyCardTemplate ────────────────────────────────────────────────────────

// Fills an empty description from the card type's template and, when the
// template enforces, refuses a create that lacks its required sections or
// fields. Called by createTask and createSubtask for every actor, before the
// transaction. One select finds the template (the project's own wins over the
// workspace's); a second one reads custom field names, only when an enforced
// template requires a custom field. A requirement whose field is gone,
// archived or no longer applies is ignored.
export async function applyCardTemplate(input: TemplateCheckInput): Promise<
  | { ok: true; description: unknown }
  | {
      error: string;
      code: typeof TEMPLATE_REQUIREMENTS_CODE;
      missing: TemplateMissing[];
    }
> {
  const [found] = await db
    .select({
      body: taskTemplate.body,
      requiredSections: taskTemplate.requiredSections,
      requiredFields: taskTemplate.requiredFields,
      enforce: taskTemplate.enforce,
    })
    .from(taskTemplate)
    .where(
      and(
        eq(taskTemplate.workspaceId, input.workspaceId),
        eq(taskTemplate.type, input.type),
        or(
          eq(taskTemplate.spaceId, input.spaceId),
          isNull(taskTemplate.spaceId)
        )
      )
    )
    .orderBy(sql`${taskTemplate.spaceId} is null`)
    .limit(1);
  if (!found) {
    return { ok: true, description: input.description };
  }

  const description =
    found.body !== null &&
    found.body !== undefined &&
    isEmptyDoc(input.description)
      ? found.body
      : input.description;

  if (
    !found.enforce ||
    (found.requiredSections.length === 0 && found.requiredFields.length === 0)
  ) {
    return { ok: true, description };
  }

  const setFieldIds = new Set(
    input.fieldValues.filter((v) => hasValue(v.value)).map((v) => v.fieldId)
  );
  const fieldNames = new Map<string, string>();
  const ids = customFieldIds(found.requiredFields);
  if (ids.length > 0) {
    for (const def of await loadFieldDefs(input.workspaceId, ids)) {
      if (!fieldApplies(def, input.spaceId)) {
        continue;
      }
      fieldNames.set(def.id, def.name);
      if (hasValue(def.defaultValue)) {
        setFieldIds.add(def.id);
      }
    }
  }

  const missing = missingRequirements({
    template: {
      body: found.body,
      requiredSections: found.requiredSections,
      requiredFields: found.requiredFields,
    },
    description,
    priority: input.priority,
    dueDateEnd: input.dueDateEnd,
    assigneeIds: input.assigneeIds,
    tagIds: input.tagIds,
    setFieldIds,
    fieldNames,
  });
  if (missing.length > 0) {
    return {
      error: TEMPLATE_REQUIREMENTS_ERROR,
      code: TEMPLATE_REQUIREMENTS_CODE,
      missing,
    };
  }
  return { ok: true, description };
}

// ─── Views ────────────────────────────────────────────────────────────────────

type TemplateRow = {
  id: string;
  spaceId: string | null;
  type: TaskType;
  name: string;
  body: unknown;
  requiredSections: string[];
  requiredFields: string[];
  enforce: boolean;
  updatedAt: Date;
};

function toView(row: TemplateRow, stale: boolean): CardTemplateView {
  return {
    id: row.id,
    scope: row.spaceId ? "project" : "workspace",
    type: row.type,
    name: row.name,
    body: row.body,
    requiredSections: row.requiredSections,
    requiredFields: row.requiredFields,
    enforce: row.enforce,
    stale,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ─── Input guards ─────────────────────────────────────────────────────────────

// A server action is callable with any JSON, so the entry points check what
// their types promise before reading it: a plain object, string ids.
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ─── Access ───────────────────────────────────────────────────────────────────

async function requireWorkspaceAdmin(
  actor: Actor,
  workspaceId: string
): Promise<TaskServiceError | null> {
  if (!(await actorCanUseWorkspace(actor, workspaceId))) {
    return { error: WORKSPACE_NOT_FOUND_ERROR };
  }
  const role = await actorWorkspaceRole(actor, workspaceId);
  return role === "OWNER" || role === "ADMIN"
    ? null
    : { error: FORBIDDEN_ERROR };
}

// The project's own row decides its workspace. A caller that names a workspace
// (`expectedWorkspaceId`) must name the right one: a project from another
// workspace is not found.
async function requireProjectAccess(
  actor: Actor,
  expectedWorkspaceId: string | null,
  projectId: string,
  minLevel: "view" | "full_access"
): Promise<{ workspaceId: string } | TaskServiceError> {
  const ctx = await resolveSpaceContext(projectId);
  if (
    !ctx ||
    (expectedWorkspaceId !== null && ctx.workspaceId !== expectedWorkspaceId) ||
    (minLevel === "full_access" && ctx.isArchived) ||
    !(await actorCanUseWorkspace(actor, ctx.workspaceId))
  ) {
    return { error: PROJECT_NOT_FOUND_ERROR };
  }
  const result = await actorCheckSpaceAccess(
    actor,
    ctx.workspaceId,
    ctx.spaceId,
    minLevel
  );
  if (result === "ok") {
    return { workspaceId: ctx.workspaceId };
  }
  return {
    error: result === "not_found" ? PROJECT_NOT_FOUND_ERROR : FORBIDDEN_ERROR,
  };
}

// ─── listCardTemplates ────────────────────────────────────────────────────────

// A project: View access; per card type the effective template (the project's
// own wins over the workspace's). A workspace: Owner/Admin; the workspace-wide
// rows only. `stale` marks a template that requires a custom field that is
// gone, archived or no longer applies.
export async function listCardTemplates(
  actor: Actor,
  where: { projectId: string } | { workspaceId: string }
): Promise<
  | { ok: true; workspaceId: string; templates: CardTemplateView[] }
  | TaskServiceError
> {
  let workspaceId: string;
  let rows: TemplateRow[];

  if (!isPlainObject(where)) {
    return { error: WORKSPACE_NOT_FOUND_ERROR };
  }
  if ("projectId" in where && typeof where.projectId !== "string") {
    return { error: PROJECT_NOT_FOUND_ERROR };
  }
  if (!("projectId" in where) && typeof where.workspaceId !== "string") {
    return { error: WORKSPACE_NOT_FOUND_ERROR };
  }

  if ("projectId" in where) {
    const access = await requireProjectAccess(
      actor,
      null,
      where.projectId,
      "view"
    );
    if ("error" in access) {
      return access;
    }
    ({ workspaceId } = access);
    const all = await selectTemplates(
      and(
        eq(taskTemplate.workspaceId, workspaceId),
        or(
          eq(taskTemplate.spaceId, where.projectId),
          isNull(taskTemplate.spaceId)
        )
      )
    );
    const byType = new Map<TaskType, TemplateRow>();
    for (const row of all) {
      const kept = byType.get(row.type);
      if (!kept || (kept.spaceId === null && row.spaceId !== null)) {
        byType.set(row.type, row);
      }
    }
    rows = [...byType.values()];
  } else {
    ({ workspaceId } = where);
    const denied = await requireWorkspaceAdmin(actor, workspaceId);
    if (denied) {
      return denied;
    }
    rows = await selectTemplates(
      and(
        eq(taskTemplate.workspaceId, workspaceId),
        isNull(taskTemplate.spaceId)
      )
    );
  }

  const ids = [
    ...new Set(rows.flatMap((r) => customFieldIds(r.requiredFields))),
  ];
  const defs = new Map<string, FieldDef>();
  if (ids.length > 0) {
    for (const def of await loadFieldDefs(workspaceId, ids)) {
      defs.set(def.id, def);
    }
  }

  return {
    ok: true,
    workspaceId,
    templates: rows.map((row) =>
      toView(
        row,
        customFieldIds(row.requiredFields).some((id) => {
          const def = defs.get(id);
          return !def || !fieldApplies(def, row.spaceId);
        })
      )
    ),
  };
}

function selectTemplates(
  condition: ReturnType<typeof and>
): Promise<TemplateRow[]> {
  return db
    .select({
      id: taskTemplate.id,
      spaceId: taskTemplate.spaceId,
      type: taskTemplate.type,
      name: taskTemplate.name,
      body: taskTemplate.body,
      requiredSections: taskTemplate.requiredSections,
      requiredFields: taskTemplate.requiredFields,
      enforce: taskTemplate.enforce,
      updatedAt: taskTemplate.updatedAt,
    })
    .from(taskTemplate)
    .where(condition)
    .orderBy(taskTemplate.type, sql`${taskTemplate.spaceId} is null`);
}

// ─── saveCardTemplate ─────────────────────────────────────────────────────────

// Mentions would notify any user id, and image and file nodes would point at
// other tasks' attachments. The editor can't make them in a template; a
// crafted call must not either.
const FORBIDDEN_NODES = new Set(["mention", "noteImage", "noteFile"]);

function hasForbiddenNode(node: unknown): boolean {
  if (typeof node !== "object" || node === null) {
    return false;
  }
  const { type, content } = node as { type?: unknown; content?: unknown };
  if (typeof type === "string" && FORBIDDEN_NODES.has(type)) {
    return true;
  }
  return Array.isArray(content) && content.some(hasForbiddenNode);
}

// The body to store, or null when it is not valid. Never throws: the size is
// read first (a document that cannot be serialized or is too big stops here),
// the clean is bounded in depth, and only then does the check walk it.
function checkedBody(body: unknown): unknown {
  let size: number;
  try {
    size = JSON.stringify(body).length;
  } catch {
    return null;
  }
  if (size > TEMPLATE_BODY_MAX_JSON) {
    return null;
  }
  const cleaned = cleanTemplateBody(body);
  if (
    !validateTiptapDoc(cleaned, { mode: "description" }).ok ||
    hasForbiddenNode(cleaned)
  ) {
    return null;
  }
  return cleaned;
}

// Built-in keys first, in their fixed order, then custom fields in the order
// given; no repeats. Null when a key is none of those.
function normalizeFields(raw: unknown): string[] | null {
  if (!(Array.isArray(raw) && raw.every((key) => typeof key === "string"))) {
    return null;
  }
  const builtIn = REQUIRED_FIELD_KEYS.filter((key) => raw.includes(key));
  const custom: string[] = [];
  for (const key of raw) {
    if ((REQUIRED_FIELD_KEYS as readonly string[]).includes(key)) {
      continue;
    }
    if (
      !key.startsWith(CUSTOM_FIELD_KEY_PREFIX) ||
      key.length === CUSTOM_FIELD_KEY_PREFIX.length
    ) {
      return null;
    }
    if (!custom.includes(key)) {
      custom.push(key);
    }
  }
  return custom.length > MAX_CUSTOM_FIELD_REQUIREMENTS
    ? null
    : [...builtIn, ...custom];
}

// Section names as stored: heading text, trimmed and collapsed, no repeats.
// Null when the list or a name is out of bounds.
function normalizeSections(raw: unknown): string[] | null {
  if (
    !(
      Array.isArray(raw) &&
      raw.length <= MAX_REQUIRED_SECTIONS &&
      raw.every((entry) => typeof entry === "string")
    )
  ) {
    return null;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const name = normalizeHeading(entry);
    if (!name || [...name].length > SECTION_NAME_MAX) {
      return null;
    }
    if (!seen.has(headingKey(name))) {
      seen.add(headingKey(name));
      out.push(name);
    }
  }
  return out;
}

// Creates or replaces the template of one card type in one scope (a project, or
// the workspace when `projectId` is null). Web actors only. A project template
// needs Full Access on the project; a workspace one needs Owner or Admin.
export async function saveCardTemplate(
  actor: Actor,
  input: {
    workspaceId: string;
    projectId: string | null;
    type: TaskType;
    name: string;
    body: unknown;
    requiredSections: string[];
    requiredFields: string[];
    enforce: boolean;
  }
): Promise<{ ok: true; template: CardTemplateView } | TaskServiceError> {
  if (actor.source !== "web") {
    return { error: FORBIDDEN_ERROR };
  }
  if (!isPlainObject(input) || typeof input.workspaceId !== "string") {
    return { error: WORKSPACE_NOT_FOUND_ERROR };
  }
  const { workspaceId, projectId } = input;
  if (projectId !== null && typeof projectId !== "string") {
    return { error: PROJECT_NOT_FOUND_ERROR };
  }
  const denied = projectId
    ? await requireProjectAccess(actor, workspaceId, projectId, "full_access")
    : await requireWorkspaceAdmin(actor, workspaceId);
  if (denied && "error" in denied) {
    return denied;
  }

  if (!isTaskType(input.type)) {
    return { error: INVALID_TYPE_ERROR };
  }
  // A server action is callable with any JSON, so check the shapes the types
  // promise before using them.
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || [...name].length > TEMPLATE_NAME_MAX) {
    return { error: TEMPLATE_NAME_ERROR };
  }
  const sections = normalizeSections(input.requiredSections);
  if (!sections) {
    return { error: TEMPLATE_SECTIONS_ERROR };
  }
  const given = input.body ?? null;
  const body = given === null ? null : checkedBody(given);
  if (given !== null && body === null) {
    return { error: TEMPLATE_BODY_ERROR };
  }
  const present = new Set(headingTexts(body).map(headingKey));
  if (sections.some((section) => !present.has(headingKey(section)))) {
    return { error: TEMPLATE_SECTION_HEADING_ERROR };
  }
  const fields = normalizeFields(input.requiredFields);
  if (!fields) {
    return { error: TEMPLATE_FIELD_ERROR };
  }

  const ids = customFieldIds(fields);
  if (ids.length > 0) {
    const found = await loadFieldDefs(workspaceId, ids);
    const byId = new Map(found.map((def) => [def.id, def]));
    const allApply = ids.every((id) => {
      const def = byId.get(id);
      return def !== undefined && fieldApplies(def, projectId);
    });
    if (!allApply) {
      return { error: TEMPLATE_CUSTOM_FIELD_ERROR };
    }
  }

  const values = {
    name,
    body,
    requiredSections: sections,
    requiredFields: fields,
    enforce: input.enforce === true,
  };
  const now = new Date();
  const [row] = await db
    .insert(taskTemplate)
    .values({
      id: createId(),
      workspaceId,
      spaceId: projectId,
      type: input.type,
      ...values,
      createdBy: actor.userId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate(
      projectId
        ? {
            target: [taskTemplate.spaceId, taskTemplate.type],
            targetWhere: isNotNull(taskTemplate.spaceId),
            set: { ...values, updatedAt: now },
          }
        : {
            target: [taskTemplate.workspaceId, taskTemplate.type],
            targetWhere: isNull(taskTemplate.spaceId),
            set: { ...values, updatedAt: now },
          }
    )
    .returning();

  void refreshWorkspace(workspaceId, [settingsPath(workspaceId, projectId)]);
  return { ok: true, template: toView(row as TemplateRow, false) };
}

function settingsPath(workspaceId: string, projectId: string | null): string {
  return projectId
    ? `/${workspaceId}/${projectId}/settings/card-templates`
    : `/${workspaceId}/settings/card-templates`;
}

// ─── deleteCardTemplate ───────────────────────────────────────────────────────

// Removes one template. Web actors only, with the same access a save needs. The
// location comes from the template's own row.
export async function deleteCardTemplate(
  actor: Actor,
  templateId: string
): Promise<{ ok: true } | TaskServiceError> {
  if (actor.source !== "web") {
    return { error: FORBIDDEN_ERROR };
  }
  if (typeof templateId !== "string") {
    return { error: TEMPLATE_NOT_FOUND_ERROR };
  }
  const [row] = await db
    .select({
      id: taskTemplate.id,
      workspaceId: taskTemplate.workspaceId,
      spaceId: taskTemplate.spaceId,
    })
    .from(taskTemplate)
    .where(eq(taskTemplate.id, templateId))
    .limit(1);
  if (!row) {
    return { error: TEMPLATE_NOT_FOUND_ERROR };
  }

  const denied = row.spaceId
    ? await requireProjectAccess(
        actor,
        row.workspaceId,
        row.spaceId,
        "full_access"
      )
    : await requireWorkspaceAdmin(actor, row.workspaceId);
  if (denied && "error" in denied) {
    // A caller who can't use the workspace or open the project learns nothing
    // about whether the template exists.
    return denied.error === PROJECT_NOT_FOUND_ERROR ||
      denied.error === WORKSPACE_NOT_FOUND_ERROR
      ? { error: TEMPLATE_NOT_FOUND_ERROR }
      : denied;
  }

  await db.delete(taskTemplate).where(eq(taskTemplate.id, row.id));
  void refreshWorkspace(row.workspaceId, [
    settingsPath(row.workspaceId, row.spaceId),
  ]);
  return { ok: true };
}
