import { createId } from "@paralleldrive/cuid2";
import { and, count, eq, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { channelMessageAttachment, workspace } from "@/db/schema";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getWorkspaceMembership } from "@/lib/permissions";
import { rateLimit } from "@/lib/rate-limit";
import { storage } from "@/lib/storage";
import { deleteAttachmentFiles } from "@/lib/storage-cleanup";

const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25MB
// Uploads a person can have waiting for a message at once.
const MAX_UNSENT_UPLOADS = 20;
const ALLOWED_MIME_PREFIXES = [
  "image/",
  "video/",
  "audio/",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats",
  "application/vnd.ms-excel",
  "application/zip",
  "application/x-zip",
  "text/",
];

function isAllowedMime(mime: string): boolean {
  return ALLOWED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix));
}

async function workspaceIsActive(workspaceId: string): Promise<boolean> {
  const [ws] = await db
    .select({ status: workspace.status })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .limit(1);
  return ws?.status === "ACTIVE";
}

// Deletes an upload's file, then its row, only when the file is gone (a missing
// file counts as deleted). The row is the only holder of the key, so if the
// file cannot be deleted the row stays and the daily sweep retries both.
async function discardUpload(attachmentId: string, key: string): Promise<void> {
  try {
    const removable = await deleteAttachmentFiles([
      { id: attachmentId, fileUrl: key },
    ]);
    if (removable.length > 0) {
      await db
        .delete(channelMessageAttachment)
        .where(eq(channelMessageAttachment.id, attachmentId));
    }
  } catch (err) {
    console.error("[channel-attachments] could not clean up an upload", err);
  }
}

export async function POST(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Rate limit: 60 attachment uploads per user per minute.
  const limit = rateLimit(`channel-attachment:${session.user.id}`, 60, 60_000);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Too many uploads. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
    );
  }

  const formData = await request.formData();
  const file = formData.get("file") as File | null;
  const workspaceId = formData.get("workspaceId") as string | null;

  if (!file || !workspaceId) {
    return NextResponse.json(
      { error: "File and workspaceId required" },
      { status: 400 }
    );
  }

  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (!membership) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // A workspace that is being deleted reads as not found, like everywhere
  // else. A file stored after its files were listed for the delete would be
  // orphaned by the cascade.
  if (!(await workspaceIsActive(workspaceId))) {
    return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
  }

  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json(
      { error: "File too large (max 25MB)" },
      { status: 400 }
    );
  }

  if (!isAllowedMime(file.type)) {
    return NextResponse.json(
      { error: "File type not allowed" },
      { status: 400 }
    );
  }

  // Uploads that wait for a message are swept after 24 h, but until then each
  // one holds a file of up to 25 MB, so one person can only have so many.
  const [unsent] = await db
    .select({ count: count() })
    .from(channelMessageAttachment)
    .where(
      and(
        eq(channelMessageAttachment.uploadedBy, session.user.id),
        isNull(channelMessageAttachment.messageId)
      )
    );
  if ((unsent?.count ?? 0) >= MAX_UNSENT_UPLOADS) {
    return NextResponse.json(
      {
        error:
          "Too many files waiting to be sent. Send your message or remove some files first.",
      },
      { status: 429 }
    );
  }

  const ext = file.name.split(".").pop() ?? "bin";
  const key = `channels/${workspaceId}/${createId()}.${ext}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  // The row goes in first and the file second, so every file that reaches
  // storage has a row holding its key (the daily sweep can then find it, even
  // if this process dies between the two steps).
  const attachmentId = createId();
  try {
    await db.insert(channelMessageAttachment).values({
      id: attachmentId,
      messageId: null, // Linked by sendChannelMessage; swept after 24 h if never sent
      uploadedBy: session.user.id,
      fileName: file.name,
      fileUrl: key,
      fileSize: file.size,
      mimeType: file.type,
      createdAt: new Date(),
    });
  } catch (err) {
    console.error(
      "[channel-attachments] could not save the attachment row",
      err
    );
    return NextResponse.json(
      { error: "Couldn't upload this file." },
      { status: 500 }
    );
  }

  try {
    await storage.upload(key, buffer, { contentType: file.type });
  } catch (err) {
    console.error("[channel-attachments] could not store the file", err);
    // A failed upload may still have written the object (a lost response).
    await discardUpload(attachmentId, key);
    return NextResponse.json(
      { error: "Couldn't upload this file." },
      { status: 500 }
    );
  }

  // The status was read before the upload, which can take seconds for a large
  // file. A workspace that started deleting meanwhile has already had its files
  // listed, so this one would be orphaned by the cascade: take it back.
  if (!(await workspaceIsActive(workspaceId))) {
    await discardUpload(attachmentId, key);
    return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
  }

  return NextResponse.json({
    id: attachmentId,
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type,
    url: `/api/files/${key}`,
  });
}
