import { createId } from "@paralleldrive/cuid2";
import { and, count, eq, max } from "drizzle-orm";
import { list, listStatus, space, spaceMember, workspace } from "@/db/schema";
import { db } from "@/lib/db";
import { getWorkspaceMembership } from "@/lib/permissions";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import type { Actor } from "@/lib/services/actor";
import { READ_ONLY_ERROR } from "@/lib/services/actor";
import { resolveSpaceContext } from "@/lib/services/resource-context";
import type {
  StatusSeed,
  StatusServiceError,
  StatusView,
} from "@/lib/services/status-service";
import {
  DEFAULT_STATUSES,
  DUPLICATE_NAME_CODE,
  statusRowsFor,
  statusSeedsFromProject,
} from "@/lib/services/status-service";
import { allowedWorkspaces } from "@/lib/services/task-context";
import { authorizeWithGate } from "@/lib/services/workspace-gate";

export const PROJECT_ADMIN_ERROR = "Only Admin and Owner can create Spaces";
// Creating a project is workspace-level, not project-scoped, so no project
// grant can cover it.
export const AGENT_PROJECT_ERROR = "Agents can't create projects.";
const PROJECT_NOT_FOUND = "Project not found";
const WORKSPACE_NOT_FOUND = "Workspace not found";
const FULL_ACCESS_ERROR = "You need Full Access to create lists in this space";
const FIRST_LIST_NAME = "List";

export type CreateProjectInput = {
  workspaceId: string;
  name: string;
  color: string;
  isPrivate: boolean;
  logoEmoji?: string | null;
  // A project in the same workspace: the new list gets that project's first
  // list's statuses instead of the defaults.
  copyStatusesFrom?: string | null;
};

export type CreateListInput = {
  name: string;
  color?: string | null;
  description?: string | null;
};

// The new rows as the caller sees them: the status fields without `listId`.
function viewsOf(rows: ReturnType<typeof statusRowsFor>): StatusView[] {
  return rows.map(({ listId: _listId, ...view }) => view);
}

// Next order index for an active list in the project (max + 1000).
export async function nextListOrderIndex(projectId: string): Promise<number> {
  const [row] = await db
    .select({ maxIdx: max(list.orderIndex) })
    .from(list)
    .where(and(eq(list.spaceId, projectId), eq(list.isArchived, false)));
  return (row?.maxIdx ?? 0) + 1000;
}

// The actor's role in the workspace, or null when the actor cannot use it. MCP
// actors go through allowedWorkspaces (token restriction, GUEST rule, ACTIVE
// workspace); web actors keep the single membership lookup they always had.
async function workspaceRoleOf(
  actor: Actor,
  workspaceId: string
): Promise<string | null> {
  if (actor.source === "mcp") {
    const [found] = await allowedWorkspaces(actor, workspaceId);
    return found?.role ?? null;
  }
  const membership = await getWorkspaceMembership(actor.userId, workspaceId);
  return membership?.role ?? null;
}

// ─── createProject ────────────────────────────────────────────────────────────

export async function createProject(
  actor: Actor,
  input: CreateProjectInput
): Promise<
  | {
      ok: true;
      workspaceId: string;
      projectId: string;
      listId: string;
      listName: string;
      statuses: StatusView[];
    }
  | StatusServiceError
> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  if (actor.agent) {
    return { error: AGENT_PROJECT_ERROR };
  }
  const { workspaceId } = input;

  const role = await workspaceRoleOf(actor, workspaceId);
  if (actor.source === "mcp" && !role) {
    return { error: WORKSPACE_NOT_FOUND };
  }
  if (role !== "OWNER" && role !== "ADMIN") {
    return { error: PROJECT_ADMIN_ERROR };
  }

  const name = input.name.trim();
  if (!name) {
    return { error: "Space name is required" };
  }

  const copied = input.copyStatusesFrom
    ? await statusSeedsFromProject(actor, workspaceId, input.copyStatusesFrom)
    : null;
  if (copied && !("ok" in copied)) {
    return copied;
  }
  const seeds: readonly StatusSeed[] = copied?.seeds ?? DEFAULT_STATUSES;

  const projectId = createId();
  const listId = createId();
  const statusRows = statusRowsFor(listId, seeds);

  const outcome = await db.transaction(
    async (tx): Promise<StatusServiceError | null> => {
      // Lock the workspace row first (the row the task and member limit gates
      // lock). The unique-name check and the next order index are checks
      // against the workspace's other projects; the lock makes parallel
      // creates take turns, so each sees the project before it.
      const [locked] = await tx
        .select({ id: workspace.id })
        .from(workspace)
        .where(eq(workspace.id, workspaceId))
        .for("update");
      if (!locked) {
        return { error: WORKSPACE_NOT_FOUND };
      }

      const existing = await tx
        .select({ id: space.id })
        .from(space)
        .where(and(eq(space.workspaceId, workspaceId), eq(space.name, name)))
        .limit(1);
      if (existing.length > 0) {
        return {
          error: `A space named "${name}" already exists in this workspace`,
          code: DUPLICATE_NAME_CODE,
        };
      }

      const [{ value: projectCount }] = await tx
        .select({ value: count() })
        .from(space)
        .where(eq(space.workspaceId, workspaceId));

      await tx.insert(space).values({
        id: projectId,
        workspaceId,
        name,
        color: input.color,
        logoEmoji: input.logoEmoji ?? null,
        isPrivate: input.isPrivate,
        createdBy: actor.userId,
        orderIndex: projectCount,
      });

      await tx.insert(spaceMember).values({
        id: createId(),
        spaceId: projectId,
        userId: actor.userId,
        permission: "FULL_ACCESS",
      });

      await tx.insert(list).values({
        id: listId,
        spaceId: projectId,
        name: FIRST_LIST_NAME,
        createdBy: actor.userId,
        orderIndex: 0,
      });

      await tx.insert(listStatus).values(statusRows);
      return null;
    }
  );
  if (outcome) {
    return outcome;
  }

  void refreshWorkspace(workspaceId);
  return {
    ok: true,
    workspaceId,
    projectId,
    listId,
    listName: FIRST_LIST_NAME,
    statuses: viewsOf(statusRows),
  };
}

// ─── createList ───────────────────────────────────────────────────────────────

export async function createList(
  actor: Actor,
  projectId: string,
  input: CreateListInput
): Promise<
  | {
      ok: true;
      workspaceId: string;
      projectId: string;
      listId: string;
      name: string;
      statuses: StatusView[];
    }
  | StatusServiceError
> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const access = await authorizeWithGate(
    actor,
    await resolveSpaceContext(projectId),
    "full_access"
  );
  if ("denied" in access) {
    return {
      error:
        access.denied === "not_found" ? PROJECT_NOT_FOUND : FULL_ACCESS_ERROR,
    };
  }
  const { ctx } = access;
  // An archived project is read-only for structure changes, so it looks like
  // a missing project.
  if (ctx.isArchived) {
    return { error: PROJECT_NOT_FOUND };
  }

  const name = input.name.trim();
  if (!name) {
    return { error: "List name is required" };
  }

  const orderIndex = await nextListOrderIndex(ctx.spaceId);
  const listId = createId();
  const statusRows = statusRowsFor(listId, DEFAULT_STATUSES);

  await db.transaction(async (tx) => {
    await tx.insert(list).values({
      id: listId,
      spaceId: ctx.spaceId,
      name,
      color: input.color ?? null,
      description: input.description ?? null,
      orderIndex,
      createdBy: actor.userId,
    });

    await tx.insert(listStatus).values(statusRows);
  });

  void refreshWorkspace(ctx.workspaceId);
  return {
    ok: true,
    workspaceId: ctx.workspaceId,
    projectId: ctx.spaceId,
    listId,
    name,
    statuses: viewsOf(statusRows),
  };
}
