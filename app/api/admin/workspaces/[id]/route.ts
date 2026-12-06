import { count, eq, inArray, sql } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import {
  comment,
  space,
  task,
  user,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { canForceDelete } from "@/components/orbit/workspaces/force-delete";
import { getAdminSession } from "@/lib/admin-auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { enqueueEmail } from "@/lib/email";
import {
  deleteUnsentChannelUploads,
  deleteWorkspaceFiles,
} from "@/lib/workspace-storage";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (ch) => HTML_ESCAPES[ch]);
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const adminSession = await getAdminSession();
  if (!adminSession) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  const [ws, members, [spacesCount], [tasksCount], [commentsCount]] =
    await Promise.all([
      db
        .select()
        .from(workspace)
        .where(eq(workspace.id, id))
        .limit(1)
        .then((r) => r[0] ?? null),
      db
        .select({
          id: workspaceMember.id,
          userId: workspaceMember.userId,
          email: workspaceMember.email,
          role: workspaceMember.role,
          status: workspaceMember.status,
          joinedAt: workspaceMember.joinedAt,
          userName: user.name,
          userEmail: user.email,
        })
        .from(workspaceMember)
        .leftJoin(user, eq(workspaceMember.userId, user.id))
        .where(eq(workspaceMember.workspaceId, id)),
      db
        .select({ count: count() })
        .from(space)
        .where(eq(space.workspaceId, id)),
      db.select({ count: count() }).from(task).where(eq(task.workspaceId, id)),
      // Count comments for tasks in this workspace via subquery
      db
        .select({ count: sql<number>`count(*)` })
        .from(comment)
        .where(
          inArray(
            comment.taskId,
            db
              .select({ id: task.id })
              .from(task)
              .where(eq(task.workspaceId, id))
          )
        ),
    ]);

  if (!ws) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({
    workspace: ws,
    members,
    stats: {
      spaces: spacesCount.count,
      tasks: tasksCount.count,
      comments: commentsCount.count,
    },
  });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const adminSession = await getAdminSession();
  if (!adminSession) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  // A JSON `null` body is valid JSON, so read through `?.`.
  const body = await req.json().catch(() => null);
  const reason = body?.reason ?? null;

  const ws = await db
    .select({
      id: workspace.id,
      name: workspace.name,
      createdBy: workspace.createdBy,
    })
    .from(workspace)
    .where(eq(workspace.id, id))
    .limit(1)
    .then((r) => r[0] ?? null);

  if (!ws) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // The server enforces the typed-name confirmation too, so a script or stray
  // request cannot delete a workspace the way the dialog would refuse.
  const confirmName: unknown = body?.confirmName;
  if (
    typeof confirmName !== "string" ||
    !canForceDelete(confirmName, ws.name)
  ) {
    return NextResponse.json(
      { error: "Type the workspace name to confirm." },
      { status: 400 }
    );
  }

  const ownerUser = ws.createdBy
    ? await db
        .select({ email: user.email })
        .from(user)
        .where(eq(user.id, ws.createdBy))
        .limit(1)
        .then((r) => r[0] ?? null)
    : null;

  // Shut the workspace first (it reads as not found everywhere, and the channel
  // upload route refuses it), so nothing new is stored while its files go. If a
  // file then cannot be deleted it stays DELETING, hidden: the delete was asked
  // for, and this route finds a workspace by id whatever its status, so the
  // admin just runs it again.
  await db
    .update(workspace)
    .set({ status: "DELETING", updatedAt: new Date() })
    .where(eq(workspace.id, id));

  // Storage first, then rows. The workspace delete cascades to every row that
  // holds a storage key, so the files go before it. If any file cannot be
  // deleted the rows stay, so a retry still finds the keys.
  const files = await deleteWorkspaceFiles(id);
  if (files.failed > 0) {
    return NextResponse.json(
      { error: "Some files could not be deleted. Try again." },
      { status: 502 }
    );
  }
  await deleteUnsentChannelUploads(id);

  await audit({
    action: "workspace_force_deleted",
    actorId: adminSession.user.id,
    actorEmail: adminSession.user.email,
    entityType: "workspace",
    entityId: id,
    description: `Admin force deleted workspace "${ws.name}"`,
    metadata: { reason },
  });

  await db.delete(workspace).where(eq(workspace.id, id));

  if (ownerUser?.email) {
    await enqueueEmail({
      to: ownerUser.email,
      subject: "Your workspace has been deleted",
      html: `<p>Your workspace <strong>${escapeHtml(ws.name)}</strong> has been deleted by an administrator.${reason ? ` Reason: ${escapeHtml(String(reason))}` : ""}</p>`,
      text: `Your workspace "${ws.name}" has been deleted by an administrator.${reason ? ` Reason: ${reason}` : ""}`,
    });
  }

  return NextResponse.json({ ok: true });
}
