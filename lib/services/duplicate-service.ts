import { and, eq } from "drizzle-orm";
import { listStatus, task } from "@/db/schema";
import { writeActivityLog } from "@/lib/activity-log";
import { db } from "@/lib/db";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import {
  type Actor,
  READ_ONLY_ERROR,
  withActorSource,
} from "@/lib/services/actor";
import { actorRequireEditAccess } from "@/lib/services/actor-access";
import { createComment } from "@/lib/services/comment-service";
import {
  resolveTaskContext,
  taskRevalidatePaths,
} from "@/lib/services/task-context";
import { linkTasks } from "@/lib/services/task-link-service";
import {
  NO_LIST_ERROR,
  setTaskStatus,
  type TaskServiceError,
} from "@/lib/services/task-service";
import { statusIdByRole } from "@/lib/status-landing";
import { notDeleted } from "@/lib/task-visibility";

// The default four-status lists have no `cancelled` role, so until an admin
// gives a closed status that role this is the answer every time.
export const CANCELLED_STATUS_MISSING_ERROR =
  "This list has no Cancelled status. Give a closed status the role cancelled first.";

// The status when it has the role `cancelled`, else null.
async function cancelledStatusOf(
  statusId: string
): Promise<{ id: string; name: string; type: string } | null> {
  const [row] = await db
    .select({
      id: listStatus.id,
      name: listStatus.name,
      type: listStatus.type,
      role: listStatus.role,
    })
    .from(listStatus)
    .where(eq(listStatus.id, statusId))
    .limit(1);
  return row?.role === "cancelled"
    ? { id: row.id, name: row.name, type: row.type }
    : null;
}

// Marks a task as a duplicate of another: links it `duplicate_of`, moves it to
// the list's first status with the role `cancelled` (a duplicate is not
// finished work), and posts an optional comment. A task already in a status
// with the role `cancelled` is not moved.
//
// It composes three existing services and is not atomic. Each step is
// idempotent, so a retry finishes a half-done call. The one exception is the
// comment: it is posted only on a call that changed something, and it is best
// effort. If it fails after the status moved, a retry changes nothing and never
// posts it, and the call still succeeds with `commentId: null`.
//
// The link goes through `linkTasks`, so the 0.12.0 rules hold: one
// duplicate-of per task, the original can't itself be a duplicate, and a task
// that has duplicates can't become one. Those errors pass through unchanged.
//
// A move into a CLOSED status sends the watchers the usual `task_completed`
// notification ("X completed ..."), a cancelled duplicate included.
export async function markDuplicate(
  actor: Actor,
  input: { taskId: string; duplicateOfTaskId: string; comment?: unknown }
): Promise<
  | {
      ok: true;
      changed: boolean;
      linked: boolean;
      status: { id: string; name: string; type: string };
      commentId: string | null;
    }
  | TaskServiceError
> {
  if (actor.scope === "read") {
    return { error: READ_ONLY_ERROR };
  }
  const ctx = await resolveTaskContext(input.taskId, actor);
  if (!ctx) {
    return { error: "Task not found" };
  }
  const permErr = await actorRequireEditAccess(
    actor,
    ctx.workspaceId,
    ctx.spaceId
  );
  if (permErr) {
    return permErr;
  }
  if (!ctx.listId) {
    return { error: NO_LIST_ERROR };
  }

  // Looked up before anything is written, so a refusal changes nothing.
  const cancelledId = await statusIdByRole(db, ctx.listId, "cancelled");
  if (!cancelledId) {
    return { error: CANCELLED_STATUS_MISSING_ERROR };
  }

  const link = await linkTasks(actor, {
    taskId: input.taskId,
    targetTaskId: input.duplicateOfTaskId,
    type: "duplicate_of",
  });
  if ("error" in link) {
    return link;
  }

  // A task already in a cancelled-role status stays there, even when it is
  // not the first one `statusIdByRole` answers: a list may have several, and a
  // repeat must not move it between them.
  const current = ctx.statusId ? await cancelledStatusOf(ctx.statusId) : null;
  const moved = current
    ? { ok: true as const, status: current, changed: false }
    : await setTaskStatus(actor, input.taskId, cancelledId, {
        sameListOnly: true,
      });
  if ("error" in moved) {
    return moved;
  }

  const changed = link.changed || moved.changed;
  let commentId: string | null = null;
  if (changed) {
    if (input.comment !== undefined && input.comment !== null) {
      const posted = await createComment(actor, input.taskId, {
        body: input.comment,
      });
      commentId = "error" in posted ? null : posted.commentId;
    }

    // The feed is readable by everyone who can open this task, and the
    // original's project may be closed to some of them, so the original is
    // named only when it is in this task's project (the rule `linkTasks` uses
    // for link events).
    const originalCtx = await resolveTaskContext(
      input.duplicateOfTaskId,
      actor
    );
    const [original] =
      originalCtx && originalCtx.spaceId === ctx.spaceId
        ? await db
            .select({ title: task.title, seqNumber: task.seqNumber })
            .from(task)
            .where(and(eq(task.id, input.duplicateOfTaskId), notDeleted()))
            .limit(1)
        : [];
    await writeActivityLog(
      input.taskId,
      actor.userId,
      "marked_duplicate",
      withActorSource(actor, {
        duplicateOfTaskId: input.duplicateOfTaskId,
        ...(original
          ? { target_title: original.title, target_number: original.seqNumber }
          : {}),
      })
    );
    // The link and the status refreshed before this row existed.
    void refreshWorkspace(ctx.workspaceId, taskRevalidatePaths(ctx), {
      taskId: ctx.taskId,
    });
  }

  return {
    ok: true,
    changed,
    linked: link.changed,
    status: moved.status,
    commentId,
  };
}
