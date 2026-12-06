import { count, eq, inArray, sql } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import {
  agent,
  channel,
  channelMessage,
  channelMessageAttachment,
  comment,
  space,
  task,
  taskAttachment,
  user,
  workspace,
  workspaceMember,
} from "@/db/schema";
import { getAdminSession } from "@/lib/admin-auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { enqueueEmail } from "@/lib/email";
import { storage } from "@/lib/storage";
import { isMissingFileError } from "@/lib/storage-cleanup";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

// Deletes stored files, never throws. A file that is already missing counts as
// deleted; other failures are logged by count only (no keys) and do not stop the
// workspace delete.
async function deleteFilesBestEffort(keys: string[], label: string) {
  const results = await Promise.allSettled(
    // An async callback turns a synchronous throw into a rejection.
    keys.map(async (key) => storage.delete(key))
  );
  const failed = results.filter(
    (r) => r.status === "rejected" && !isMissingFileError(r.reason)
  ).length;
  if (failed > 0) {
    console.error(
      `[admin] ${failed} ${label} could not be deleted from storage`
    );
  }
}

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
  const body = await req.json().catch(() => ({}));
  const reason = body.reason ?? null;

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

  const ownerUser = ws.createdBy
    ? await db
        .select({ email: user.email })
        .from(user)
        .where(eq(user.id, ws.createdBy))
        .limit(1)
        .then((r) => r[0] ?? null)
    : null;

  await audit({
    action: "workspace_force_deleted",
    actorId: adminSession.user.id,
    actorEmail: adminSession.user.email,
    entityType: "workspace",
    entityId: id,
    description: `Admin force deleted workspace "${ws.name}"`,
    metadata: { reason },
  });

  // The workspace delete cascades to its tasks and their attachment rows, which
  // leaves the stored files unreachable (rows hold the only keys). Delete the
  // files of every task, trashed ones included, first. A failure does not stop
  // the delete, and a file that is already missing is fine.
  const taskFiles = await db
    .select({ fileUrl: taskAttachment.fileUrl })
    .from(taskAttachment)
    .innerJoin(task, eq(taskAttachment.taskId, task.id))
    .where(eq(task.workspaceId, id));
  await deleteFilesBestEffort(
    taskFiles.map((f) => f.fileUrl),
    `task file(s) of workspace ${id}`
  );

  // Channel message attachments cascade the same way (workspace, channel,
  // message, attachment row), so their files go first too.
  const channelFiles = await db
    .select({ fileUrl: channelMessageAttachment.fileUrl })
    .from(channelMessageAttachment)
    .innerJoin(
      channelMessage,
      eq(channelMessageAttachment.messageId, channelMessage.id)
    )
    .innerJoin(channel, eq(channelMessage.channelId, channel.id))
    .where(eq(channel.workspaceId, id));
  await deleteFilesBestEffort(
    channelFiles.map((f) => f.fileUrl),
    `channel file(s) of workspace ${id}`
  );

  // The same cascade reaches the workspace's agents and their avatar files.
  const agentImages = await db
    .select({ image: agent.image })
    .from(agent)
    .where(eq(agent.workspaceId, id));
  await Promise.allSettled(
    agentImages.flatMap(({ image }) => (image ? [storage.delete(image)] : []))
  );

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
