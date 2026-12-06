import { count, eq, inArray, like, or, sql } from "drizzle-orm";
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
import { canForceDelete } from "@/components/orbit/workspaces/force-delete";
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

// Keys deleted at once. A large workspace can hold thousands of files.
const DELETE_BATCH_SIZE = 50;

// Where the channel upload route stores a workspace's files.
function channelKeyPrefix(workspaceId: string): string {
  return `channels/${workspaceId}/`;
}

// Deletes stored files in batches and never throws. Every key is tried. A file
// that is already missing counts as deleted. Returns how many could not be
// deleted; the caller decides what that means (keys are never logged).
async function deleteFiles(keys: string[]): Promise<number> {
  let failed = 0;
  for (let i = 0; i < keys.length; i += DELETE_BATCH_SIZE) {
    const results = await Promise.allSettled(
      // An async callback turns a synchronous throw into a rejection.
      keys
        .slice(i, i + DELETE_BATCH_SIZE)
        .map(async (key) => storage.delete(key))
    );
    failed += results.filter(
      (r) => r.status === "rejected" && !isMissingFileError(r.reason)
    ).length;
  }
  return failed;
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

  // The workspace delete cascades to its tasks and their attachment rows, which
  // leaves the stored files unreachable (rows hold the only keys). Delete the
  // files of every task, trashed ones included, first.
  const taskFiles = await db
    .select({ fileUrl: taskAttachment.fileUrl })
    .from(taskAttachment)
    .innerJoin(task, eq(taskAttachment.taskId, task.id))
    .where(eq(task.workspaceId, id));

  // Channel message attachments cascade the same way (workspace, channel,
  // message, attachment row). A row not yet tied to a message has no channel
  // to join through, so it is found by its key prefix too.
  const channelFiles = await db
    .select({ fileUrl: channelMessageAttachment.fileUrl })
    .from(channelMessageAttachment)
    .leftJoin(
      channelMessage,
      eq(channelMessageAttachment.messageId, channelMessage.id)
    )
    .leftJoin(channel, eq(channelMessage.channelId, channel.id))
    .where(
      or(
        eq(channel.workspaceId, id),
        like(channelMessageAttachment.fileUrl, `${channelKeyPrefix(id)}%`)
      )
    );

  // The same cascade reaches the workspace's agents and their avatar files.
  const agentImages = await db
    .select({ image: agent.image })
    .from(agent)
    .where(eq(agent.workspaceId, id));

  // Storage first, then rows. If any file cannot be deleted the rows stay, so a
  // retry still finds the keys; a file that is already missing counts as deleted.
  const failedFiles = await deleteFiles([
    ...taskFiles.map((f) => f.fileUrl),
    ...channelFiles.map((f) => f.fileUrl),
    ...agentImages.flatMap(({ image }) => (image ? [image] : [])),
  ]);
  if (failedFiles > 0) {
    console.error(
      `[admin] ${failedFiles} file(s) of workspace ${id} could not be deleted from storage; the workspace was kept`
    );
    return NextResponse.json(
      { error: "Some files could not be deleted. Try again." },
      { status: 502 }
    );
  }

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
