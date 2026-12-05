import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  or,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { agent, notification, user, workspace } from "@/db/schema";
import { auth } from "@/lib/auth";
import {
  authorDisplay,
  authorTypeOf,
  normalizeAgentFields,
  systemActorName,
} from "@/lib/author";
import { db } from "@/lib/db";
import {
  EVENT_TRIGGERS,
  NOTIFICATIONS_PAGE_SIZE,
} from "@/lib/notifications/filters";

// The named agent a session ran under, for "via <agent>".
const parentAgent = alias(agent, "parent_agent");

export async function DELETE(req: NextRequest) {
  void req;
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const deleted = await db
    .delete(notification)
    .where(eq(notification.recipientId, session.user.id))
    .returning({ id: notification.id });

  return NextResponse.json({ ok: true, count: deleted.length });
}

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;
  const { searchParams } = req.nextUrl;
  const filter = searchParams.get("filter") ?? "all";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  // Advanced filters — all optional and combined with AND.
  const search = searchParams.get("q")?.trim();
  const workspaceFilter = searchParams.get("workspace");
  const actorFilter = searchParams.get("actor");
  const event = searchParams.get("event");
  const after = searchParams.get("after");
  const before = searchParams.get("before");

  // `scopeConditions` = everything the user narrowed the Inbox down to
  // (workspace / actor / event / date / search), WITHOUT the All·Unread·Mentions
  // tab. The tabs replace each other, so the unread count means "how many
  // unread you'd see if you switched to the Unread tab with these same
  // filters" — which is what the header badge and the Unread tab badge both
  // show.
  const scopeConditions: SQL[] = [eq(notification.recipientId, userId)];

  if (workspaceFilter) {
    scopeConditions.push(eq(notification.workspaceId, workspaceFilter));
  }

  if (actorFilter) {
    scopeConditions.push(eq(notification.actorId, actorFilter));
  }

  if (event) {
    const triggers = EVENT_TRIGGERS[event];
    if (triggers?.length) {
      scopeConditions.push(inArray(notification.triggerType, triggers));
    }
  }

  // Date range (bounds are computed client-side in the viewer's timezone and
  // sent as ISO instants, so they stay consistent with the client grouping).
  if (after) {
    scopeConditions.push(gte(notification.createdAt, new Date(after)));
  }
  if (before) {
    scopeConditions.push(lt(notification.createdAt, new Date(before)));
  }

  // Free-text search across the message, actor name, agent name and workspace
  // name (the task title is already embedded in the notification title).
  if (search) {
    const like = `%${search}%`;
    const matches = or(
      ilike(notification.title, like),
      ilike(notification.body, like),
      ilike(user.name, like),
      ilike(agent.name, like),
      ilike(workspace.name, like)
    );
    if (matches) {
      scopeConditions.push(matches);
    }
  }

  // The tab narrows the LIST on top of the scope above; it deliberately does
  // not narrow the unread count.
  const conditions: SQL[] = [...scopeConditions];
  if (filter === "unread") {
    conditions.push(eq(notification.isRead, false));
  } else if (filter === "mentions") {
    conditions.push(
      inArray(notification.triggerType, [
        "mention_comment",
        "mention_description",
      ])
    );
  }

  const [notifications, unreadCountResult, totalCountResult] =
    await Promise.all([
      db
        .select({
          id: notification.id,
          workspaceId: notification.workspaceId,
          actorId: notification.actorId,
          triggerType: notification.triggerType,
          entityType: notification.entityType,
          entityId: notification.entityId,
          title: notification.title,
          body: notification.body,
          isRead: notification.isRead,
          readAt: notification.readAt,
          createdAt: notification.createdAt,
          actorName: user.name,
          actorImage: user.image,
          actorAgentId: notification.actorAgentId,
          actorAgentName: agent.name,
          actorAgentImage: agent.image,
          actorAgentParentId: agent.parentAgentId,
          actorAgentParentName: parentAgent.name,
          workspaceName: workspace.name,
          workspaceIcon: workspace.logoEmoji,
        })
        .from(notification)
        .leftJoin(user, eq(user.id, notification.actorId))
        .leftJoin(agent, eq(agent.id, notification.actorAgentId))
        .leftJoin(parentAgent, eq(parentAgent.id, agent.parentAgentId))
        .leftJoin(workspace, eq(workspace.id, notification.workspaceId))
        .where(and(...conditions))
        .orderBy(desc(notification.createdAt))
        .limit(NOTIFICATIONS_PAGE_SIZE)
        .offset((page - 1) * NOTIFICATIONS_PAGE_SIZE),
      // Unread count for the ACTIVE filter scope — the same joins as the list
      // query, since the free-text search reaches into `user` / `agent` /
      // `workspace`.
      db
        .select({ count: count() })
        .from(notification)
        .leftJoin(user, eq(user.id, notification.actorId))
        .leftJoin(agent, eq(agent.id, notification.actorAgentId))
        .leftJoin(workspace, eq(workspace.id, notification.workspaceId))
        .where(and(...scopeConditions, eq(notification.isRead, false))),
      db
        .select({ count: count() })
        .from(notification)
        .leftJoin(user, eq(user.id, notification.actorId))
        .leftJoin(agent, eq(agent.id, notification.actorAgentId))
        .leftJoin(workspace, eq(workspace.id, notification.workspaceId))
        .where(and(...conditions)),
    ]);

  const unreadCount = unreadCountResult[0]?.count ?? 0;
  const totalCount = totalCountResult[0]?.count ?? 0;

  // actorId / actorName stay the owner's; the agent fields say which agent
  // acted for them. A deleted agent reads "Deleted agent".
  const items = notifications.map((row) => {
    const { actorAgentParentId, actorAgentParentName, ...n } = row;
    const a = normalizeAgentFields({
      agentId: n.actorAgentId,
      agentName: n.actorAgentName,
      agentImage: n.actorAgentImage,
    });
    // A system actor (GitHub) is no user row: the join found no name, so it is
    // named here, never left to read as a deleted user.
    const system = systemActorName(n.actorId);
    return {
      ...n,
      actorName: system ?? n.actorName,
      actorImage: system ? null : n.actorImage,
      actorType: authorTypeOf(a.agentId, n.actorId),
      actorAgentId: a.agentId,
      actorAgentName: a.agentName,
      actorAgentImage: a.agentImage,
      actorAgentVia: authorDisplay({
        ...a,
        userName: null,
        userImage: null,
        agentParentId: actorAgentParentId,
        agentParentName: actorAgentParentName,
      }).via,
    };
  });

  return NextResponse.json({
    notifications: items,
    unreadCount,
    totalCount,
    page,
  });
}
