"use server";

import { createId } from "@paralleldrive/cuid2";
import { and, asc, desc, eq, inArray, isNull, like, lt } from "drizzle-orm";
import { headers } from "next/headers";
import {
  channel,
  channelMember,
  channelMessage,
  channelMessageAttachment,
  user,
  workspaceMember,
} from "@/db/schema";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { createNotifications } from "@/lib/notifications/create-notification";
import { getWorkspaceMembership } from "@/lib/permissions";
import { refreshWorkspace } from "@/lib/realtime/refresh";
import { deleteAttachmentFiles } from "@/lib/storage-cleanup";
import { resolveChannelContext } from "@/lib/services/resource-context";

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function getSessionUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return null;
  }
  return session.user;
}

async function requireWorkspaceMember(userId: string, workspaceId: string) {
  const membership = await getWorkspaceMembership(userId, workspaceId);
  if (!membership) {
    return null;
  }
  return membership;
}

// The channel id comes from the client: it must belong to the workspace the
// caller was just checked against.
async function channelInWorkspace(channelId: string, workspaceId: string) {
  const ch = await resolveChannelContext(channelId);
  return !!ch && ch.workspaceId === workspaceId;
}

// The caller's role in one channel, or null when they are not in it.
async function channelRoleOf(
  userId: string,
  channelId: string
): Promise<"ADMIN" | "MEMBER" | null> {
  const [row] = await db
    .select({ role: channelMember.role })
    .from(channelMember)
    .where(
      and(eq(channelMember.channelId, channelId), eq(channelMember.userId, userId))
    )
    .limit(1);
  return row?.role ?? null;
}

// Guests only reach channels they were added to. Other workspace roles see
// every channel of the workspace, so they need no lookup.
async function guestCanSee(
  role: string,
  userId: string,
  channelId: string
): Promise<boolean> {
  if (role !== "GUEST") {
    return true;
  }
  return (await channelRoleOf(userId, channelId)) !== null;
}

// Thrown inside the send transaction to roll back a message that would be empty.
class NothingToPostError extends Error {}

const FILES_NOT_DELETED = "Some files could not be deleted. Try again.";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ChannelSummary {
  createdAt: Date;
  id: string;
  name: string;
}

export interface ChannelMemberInfo {
  email: string;
  image: string | null;
  joinedAt: Date;
  name: string;
  role: string;
  userId: string;
}

export interface ChannelMessageInfo {
  attachments: {
    id: string;
    fileName: string;
    fileUrl: string;
    fileSize: number;
    mimeType: string;
  }[];
  content: string;
  createdAt: Date;
  id: string;
  isDeleted: boolean;
  senderEmail: string;
  senderId: string;
  senderImage: string | null;
  senderName: string | null;
}

// ─── getChannels ──────────────────────────────────────────────────────────────

export async function getChannels(
  workspaceId: string
): Promise<{ channels: ChannelSummary[] } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  const channels = await db
    .select({
      id: channel.id,
      name: channel.name,
      createdAt: channel.createdAt,
    })
    .from(channel)
    .where(eq(channel.workspaceId, workspaceId))
    .orderBy(asc(channel.createdAt));

  if (membership.role === "GUEST") {
    const mine = await db
      .select({ channelId: channelMember.channelId })
      .from(channelMember)
      .where(eq(channelMember.userId, sessionUser.id));
    const ids = new Set(mine.map((m) => m.channelId));
    return { channels: channels.filter((c) => ids.has(c.id)) };
  }

  return { channels };
}

// ─── getChannelDetails ────────────────────────────────────────────────────────

export async function getChannelDetails(
  workspaceId: string,
  channelId: string
): Promise<{ channel: ChannelSummary } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  const [ch] = await db
    .select({
      id: channel.id,
      name: channel.name,
      createdAt: channel.createdAt,
    })
    .from(channel)
    .where(and(eq(channel.id, channelId), eq(channel.workspaceId, workspaceId)))
    .limit(1);

  if (!ch) {
    return { error: "Channel not found" };
  }

  if (!(await guestCanSee(membership.role, sessionUser.id, channelId))) {
    return { error: "Channel not found" };
  }

  return { channel: ch };
}

// ─── createChannel ────────────────────────────────────────────────────────────

export async function createChannel(
  workspaceId: string,
  name: string
): Promise<{ channelId: string } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  const trimmed = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\-_ ]/g, "");
  if (!trimmed || trimmed.length < 1) {
    return { error: "Channel name is required" };
  }
  if (trimmed.length > 50) {
    return { error: "Channel name too long" };
  }

  // Check uniqueness
  const [existing] = await db
    .select({ id: channel.id })
    .from(channel)
    .where(and(eq(channel.workspaceId, workspaceId), eq(channel.name, trimmed)))
    .limit(1);

  if (existing) {
    return { error: `Channel "${trimmed}" already exists` };
  }

  const channelId = createId();
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx.insert(channel).values({
      id: channelId,
      workspaceId,
      name: trimmed,
      createdBy: sessionUser.id,
      createdAt: now,
      updatedAt: now,
    });

    // Auto-add creator as ADMIN
    await tx.insert(channelMember).values({
      channelId,
      userId: sessionUser.id,
      role: "ADMIN",
      joinedAt: now,
    });
  });

  void refreshWorkspace(workspaceId);
  return { channelId };
}

// ─── deleteChannel ────────────────────────────────────────────────────────────

export async function deleteChannel(
  workspaceId: string,
  channelId: string
): Promise<{ ok: true } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  // Only workspace admins/owners or channel admins can delete
  const isWsAdmin = membership.role === "OWNER" || membership.role === "ADMIN";

  if (!isWsAdmin) {
    const [chMember] = await db
      .select({ role: channelMember.role })
      .from(channelMember)
      .where(
        and(
          eq(channelMember.channelId, channelId),
          eq(channelMember.userId, sessionUser.id)
        )
      )
      .limit(1);

    if (chMember?.role !== "ADMIN") {
      return { error: "Only channel admins can delete channels" };
    }
  }

  // The delete cascades to the messages and their attachment rows, which hold
  // the only copy of each file key. Delete the files first; if any cannot be
  // deleted, keep the channel (and that file's row) so the delete can be retried.
  const files = await db
    .select({
      id: channelMessageAttachment.id,
      fileUrl: channelMessageAttachment.fileUrl,
    })
    .from(channelMessageAttachment)
    .innerJoin(
      channelMessage,
      eq(channelMessageAttachment.messageId, channelMessage.id)
    )
    .innerJoin(channel, eq(channelMessage.channelId, channel.id))
    .where(
      and(eq(channel.id, channelId), eq(channel.workspaceId, workspaceId))
    );
  if (files.length > 0) {
    const removable = await deleteAttachmentFiles(files);
    if (removable.length > 0) {
      await db
        .delete(channelMessageAttachment)
        .where(inArray(channelMessageAttachment.id, removable));
    }
    if (removable.length < files.length) {
      return { error: FILES_NOT_DELETED };
    }
  }

  await db
    .delete(channel)
    .where(
      and(eq(channel.id, channelId), eq(channel.workspaceId, workspaceId))
    );

  void refreshWorkspace(workspaceId);
  return { ok: true };
}

// ─── getChannelMembers ────────────────────────────────────────────────────────

export async function getChannelMembers(
  workspaceId: string,
  channelId: string
): Promise<{ members: ChannelMemberInfo[] } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  if (!(await channelInWorkspace(channelId, workspaceId))) {
    return { error: "Channel not found" };
  }

  if (!(await guestCanSee(membership.role, sessionUser.id, channelId))) {
    return { error: "Channel not found" };
  }

  const rows = await db
    .select({
      userId: channelMember.userId,
      name: user.name,
      email: user.email,
      image: user.image,
      role: channelMember.role,
      joinedAt: channelMember.joinedAt,
    })
    .from(channelMember)
    .innerJoin(user, eq(channelMember.userId, user.id))
    .where(eq(channelMember.channelId, channelId))
    .orderBy(asc(channelMember.joinedAt));

  return {
    members: rows.map((r) => ({
      userId: r.userId,
      name: r.name?.trim() || r.email,
      email: r.email,
      image: r.image ?? null,
      role: r.role,
      joinedAt: r.joinedAt,
    })),
  };
}

// ─── addChannelMember ─────────────────────────────────────────────────────────

export async function addChannelMember(
  workspaceId: string,
  channelId: string,
  userId: string,
  role: "ADMIN" | "MEMBER" = "MEMBER"
): Promise<{ ok: true } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  if (membership.role === "GUEST") {
    return { error: "Guests can't add channel members" };
  }

  // Verify target is a workspace member
  const targetMembership = await requireWorkspaceMember(userId, workspaceId);
  if (!targetMembership) {
    return { error: "User is not a workspace member" };
  }

  // Check channel exists and belongs to workspace
  const [ch] = await db
    .select({ id: channel.id })
    .from(channel)
    .where(and(eq(channel.id, channelId), eq(channel.workspaceId, workspaceId)))
    .limit(1);

  if (!ch) {
    return { error: "Channel not found" };
  }

  // Channel managers (workspace OWNER/ADMIN or channel ADMIN) may grant any
  // role and change an existing member's role. Everyone else may only add
  // plain members and never touches an existing row.
  const isManager =
    membership.role === "OWNER" ||
    membership.role === "ADMIN" ||
    (await channelRoleOf(sessionUser.id, channelId)) === "ADMIN";

  if (!isManager) {
    if (role !== "MEMBER") {
      return { error: "Only channel admins can grant the admin role" };
    }
    await db
      .insert(channelMember)
      .values({ channelId, userId, role, joinedAt: new Date() })
      .onConflictDoNothing();
    void refreshWorkspace(workspaceId);
    return { ok: true };
  }

  try {
    await db.insert(channelMember).values({
      channelId,
      userId,
      role,
      joinedAt: new Date(),
    });
  } catch {
    // Already a member — update role instead
    await db
      .update(channelMember)
      .set({ role })
      .where(
        and(
          eq(channelMember.channelId, channelId),
          eq(channelMember.userId, userId)
        )
      );
  }

  void refreshWorkspace(workspaceId);
  return { ok: true };
}

// ─── removeChannelMember ──────────────────────────────────────────────────────

export async function removeChannelMember(
  workspaceId: string,
  channelId: string,
  userId: string
): Promise<{ ok: true } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  if (!(await channelInWorkspace(channelId, workspaceId))) {
    return { error: "Channel not found" };
  }

  // Anyone may leave; removing someone else needs a channel manager.
  if (userId !== sessionUser.id) {
    const isManager =
      membership.role === "OWNER" ||
      membership.role === "ADMIN" ||
      (await channelRoleOf(sessionUser.id, channelId)) === "ADMIN";
    if (!isManager) {
      return { error: "Only channel admins can remove members" };
    }
  }

  await db
    .delete(channelMember)
    .where(
      and(
        eq(channelMember.channelId, channelId),
        eq(channelMember.userId, userId)
      )
    );

  void refreshWorkspace(workspaceId);
  return { ok: true };
}

// ─── getChannelMessages ───────────────────────────────────────────────────────

export async function getChannelMessages(
  workspaceId: string,
  channelId: string,
  cursor?: string // ISO date string for pagination
): Promise<
  { messages: ChannelMessageInfo[]; hasMore: boolean } | { error: string }
> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  if (!(await channelInWorkspace(channelId, workspaceId))) {
    return { error: "Channel not found" };
  }

  if (!(await guestCanSee(membership.role, sessionUser.id, channelId))) {
    return { error: "Channel not found" };
  }

  const PAGE_SIZE = 50;

  const conditions = [eq(channelMessage.channelId, channelId)];
  if (cursor) {
    conditions.push(lt(channelMessage.createdAt, new Date(cursor)));
  }

  const rows = await db
    .select({
      id: channelMessage.id,
      senderId: channelMessage.senderId,
      senderName: user.name,
      senderEmail: user.email,
      senderImage: user.image,
      content: channelMessage.content,
      isDeleted: channelMessage.isDeleted,
      createdAt: channelMessage.createdAt,
    })
    .from(channelMessage)
    .leftJoin(user, eq(channelMessage.senderId, user.id))
    .where(and(...conditions))
    .orderBy(desc(channelMessage.createdAt))
    .limit(PAGE_SIZE + 1);

  const hasMore = rows.length > PAGE_SIZE;
  const pageRows = hasMore ? rows.slice(0, PAGE_SIZE) : rows;

  // Fetch attachments for the live messages. A deleted message shows none, even
  // while a file that could not be deleted keeps its row.
  const messageIds = pageRows.filter((r) => !r.isDeleted).map((r) => r.id);
  const attachmentMap = new Map<string, ChannelMessageInfo["attachments"]>();

  if (messageIds.length > 0) {
    const attachments = await db
      .select({
        id: channelMessageAttachment.id,
        messageId: channelMessageAttachment.messageId,
        fileName: channelMessageAttachment.fileName,
        fileUrl: channelMessageAttachment.fileUrl,
        fileSize: channelMessageAttachment.fileSize,
        mimeType: channelMessageAttachment.mimeType,
      })
      .from(channelMessageAttachment)
      .where(inArray(channelMessageAttachment.messageId, messageIds))
      .orderBy(asc(channelMessageAttachment.createdAt));

    for (const a of attachments) {
      // The query matches message ids, so none is null; this narrows the type.
      if (!a.messageId) {
        continue;
      }
      if (!attachmentMap.has(a.messageId)) {
        attachmentMap.set(a.messageId, []);
      }
      attachmentMap.get(a.messageId)!.push({
        id: a.id,
        fileName: a.fileName,
        fileUrl: `/api/files/${a.fileUrl}`,
        fileSize: a.fileSize,
        mimeType: a.mimeType,
      });
    }
  }

  // Return in chronological order (oldest first)
  const messages: ChannelMessageInfo[] = pageRows.reverse().map((r) => ({
    id: r.id,
    senderId: r.senderId,
    senderName: r.senderName ?? null,
    senderEmail: r.senderEmail ?? "",
    senderImage: r.senderImage ?? null,
    content: r.content,
    isDeleted: r.isDeleted,
    createdAt: r.createdAt,
    attachments: attachmentMap.get(r.id) ?? [],
  }));

  return { messages, hasMore };
}

// ─── sendChannelMessage ───────────────────────────────────────────────────────

export async function sendChannelMessage(
  workspaceId: string,
  channelId: string,
  content: string,
  attachmentIds?: string[],
  mentionedUserIds?: string[]
): Promise<{ messageId: string } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  if (!(await channelInWorkspace(channelId, workspaceId))) {
    return { error: "Channel not found" };
  }

  if (!(await guestCanSee(membership.role, sessionUser.id, channelId))) {
    return { error: "Channel not found" };
  }

  const trimmed = content.trim();
  if (!trimmed && (!attachmentIds || attachmentIds.length === 0)) {
    return { error: "Message cannot be empty" };
  }

  const messageId = createId();
  const now = new Date();

  // The message and its uploads go in together: a message with nothing in it
  // (no text and no upload that could still be linked) is rolled back.
  try {
    await db.transaction(async (tx) => {
      await tx.insert(channelMessage).values({
        id: messageId,
        channelId,
        senderId: sessionUser.id,
        content: trimmed,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });

      // Link pre-uploaded attachments to this message: only the caller's own,
      // still-unsent uploads (no message yet), stored for this workspace. A row
      // has no channel or workspace column; the upload route puts the workspace
      // id in the key (`channels/<workspaceId>/...`), so a file from another
      // workspace cannot be linked here. An upload can be gone by now (swept
      // after 24 h), so the rows actually linked are counted.
      if (attachmentIds && attachmentIds.length > 0) {
        const linked = await tx
          .update(channelMessageAttachment)
          .set({ messageId })
          .where(
            and(
              inArray(channelMessageAttachment.id, attachmentIds),
              eq(channelMessageAttachment.uploadedBy, sessionUser.id),
              isNull(channelMessageAttachment.messageId),
              like(
                channelMessageAttachment.fileUrl,
                `channels/${workspaceId}/%`
              )
            )
          )
          .returning({ id: channelMessageAttachment.id });
        if (!trimmed && linked.length === 0) {
          throw new NothingToPostError();
        }
      }
    });
  } catch (err) {
    if (err instanceof NothingToPostError) {
      return {
        error: "The attachments are no longer available. Upload them again.",
      };
    }
    throw err;
  }

  // Send mention notifications, only to ACTIVE members of this workspace
  const mentionedRows =
    mentionedUserIds && mentionedUserIds.length > 0
      ? await db
          .select({
            userId: workspaceMember.userId,
            role: workspaceMember.role,
          })
          .from(workspaceMember)
          .where(
            and(
              eq(workspaceMember.workspaceId, workspaceId),
              eq(workspaceMember.status, "ACTIVE"),
              inArray(workspaceMember.userId, mentionedUserIds)
            )
          )
      : [];

  // Guests only see channels they belong to, so a mentioned guest outside
  // this channel must not get the message text in a notification.
  const guestIds = mentionedRows.flatMap((m) =>
    m.role === "GUEST" && m.userId ? [m.userId] : []
  );
  const guestsInChannel =
    guestIds.length > 0
      ? new Set(
          (
            await db
              .select({ userId: channelMember.userId })
              .from(channelMember)
              .where(
                and(
                  eq(channelMember.channelId, channelId),
                  inArray(channelMember.userId, guestIds)
                )
              )
          ).map((r) => r.userId)
        )
      : new Set<string>();
  const mentionedMembers = mentionedRows.filter(
    (m) => m.role !== "GUEST" || (!!m.userId && guestsInChannel.has(m.userId))
  );

  if (mentionedMembers.length > 0) {
    const [ch] = await db
      .select({ name: channel.name })
      .from(channel)
      .where(eq(channel.id, channelId))
      .limit(1);

    const actorName = sessionUser.name ?? sessionUser.email ?? "Someone";

    void createNotifications({
      workspaceId,
      actorId: sessionUser.id,
      recipientIds: mentionedMembers.flatMap((m) =>
        m.userId ? [m.userId] : []
      ),
      triggerType: "mention_comment",
      entityType: "COMMENT",
      entityId: messageId,
      title: `${actorName} mentioned you in #${ch?.name ?? "channel"}`,
      body: trimmed.slice(0, 160),
    });
  }

  return { messageId };
}

// ─── deleteChannelMessage ─────────────────────────────────────────────────────

export async function deleteChannelMessage(
  workspaceId: string,
  channelId: string,
  messageId: string
): Promise<{ ok: true } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  if (!(await channelInWorkspace(channelId, workspaceId))) {
    return { error: "Channel not found" };
  }

  if (!(await guestCanSee(membership.role, sessionUser.id, channelId))) {
    return { error: "Channel not found" };
  }

  const [msg] = await db
    .select({ senderId: channelMessage.senderId })
    .from(channelMessage)
    .where(
      and(
        eq(channelMessage.id, messageId),
        eq(channelMessage.channelId, channelId)
      )
    )
    .limit(1);

  if (!msg) {
    return { error: "Message not found" };
  }

  const isWsAdmin = membership.role === "OWNER" || membership.role === "ADMIN";
  if (msg.senderId !== sessionUser.id && !isWsAdmin) {
    return { error: "You can only delete your own messages" };
  }

  // Mark the message deleted first: readers and the file route refuse a deleted
  // message's files from here on, even if a file below cannot be removed yet.
  await db
    .update(channelMessage)
    .set({ isDeleted: true, content: "", updatedAt: new Date() })
    .where(eq(channelMessage.id, messageId));

  // Then its files, storage first. A file that cannot be deleted keeps its row
  // (the key), and the daily sweep retries it.
  const files = await db
    .select({
      id: channelMessageAttachment.id,
      fileUrl: channelMessageAttachment.fileUrl,
    })
    .from(channelMessageAttachment)
    .where(eq(channelMessageAttachment.messageId, messageId));
  if (files.length > 0) {
    const removable = await deleteAttachmentFiles(files);
    if (removable.length > 0) {
      await db
        .delete(channelMessageAttachment)
        .where(inArray(channelMessageAttachment.id, removable));
    }
  }

  return { ok: true };
}

// ─── getWorkspaceMembers (for mention autocomplete) ───────────────────────────

export interface MentionableMember {
  email: string;
  id: string;
  image: string | null;
  name: string;
}

export async function getChannelMentionableMembers(
  workspaceId: string
): Promise<{ members: MentionableMember[] } | { error: string }> {
  const sessionUser = await getSessionUser();
  if (!sessionUser) {
    return { error: "Unauthorized" };
  }

  const membership = await requireWorkspaceMember(sessionUser.id, workspaceId);
  if (!membership) {
    return { error: "Unauthorized" };
  }

  const rows = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
    })
    .from(workspaceMember)
    .innerJoin(user, eq(workspaceMember.userId, user.id))
    .where(
      and(
        eq(workspaceMember.workspaceId, workspaceId),
        eq(workspaceMember.status, "ACTIVE")
      )
    );

  return {
    members: rows.map((r) => ({
      id: r.id,
      name: r.name?.trim() || r.email,
      email: r.email,
      image: r.image ?? null,
    })),
  };
}
