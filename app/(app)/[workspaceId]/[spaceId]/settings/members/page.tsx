import { and, eq, inArray } from "drizzle-orm";
import { SpaceMembersManager } from "@/components/space/space-members-manager";
import { PRODUCT_NAME } from "@/config/platform";
import { spaceMember, workspaceMember } from "@/db/schema";
import { user } from "@/db/schema/auth";
import { db } from "@/lib/db";
import { requireSpaceSettingsPage } from "@/lib/page-guards";

interface PageProps {
  params: Promise<{ workspaceId: string; spaceId: string }>;
}

export const metadata = { title: `Project Members — ${PRODUCT_NAME}` };

export default async function SpaceMembersPage({ params }: PageProps) {
  const { workspaceId, spaceId } = await params;
  await requireSpaceSettingsPage(workspaceId, spaceId);

  const spaceMembers = await db
    .select({
      id: spaceMember.id,
      userId: spaceMember.userId,
      permission: spaceMember.permission,
    })
    .from(spaceMember)
    .where(eq(spaceMember.spaceId, spaceId))
    .orderBy(spaceMember.createdAt);

  const spaceMemberUserIds = spaceMembers.map((m) => m.userId);
  const spaceUsers = spaceMemberUserIds.length
    ? await db
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          image: user.image,
        })
        .from(user)
        .where(inArray(user.id, spaceMemberUserIds))
    : [];
  const userById = new Map(spaceUsers.map((u) => [u.id, u]));

  const members = spaceMembers.map((m) => ({
    ...m,
    user: userById.get(m.userId) ?? {
      id: m.userId,
      name: null,
      email: "",
      image: null,
    },
  }));

  // All active workspace members for the Add dropdown
  const wsMembersRaw = await db
    .select({ userId: workspaceMember.userId })
    .from(workspaceMember)
    .where(
      and(
        eq(workspaceMember.workspaceId, workspaceId),
        eq(workspaceMember.status, "ACTIVE")
      )
    );

  const wsUserIds = wsMembersRaw
    .map((m) => m.userId)
    .filter((id): id is string => !!id);
  const wsUsers = wsUserIds.length
    ? await db
        .select({ id: user.id, name: user.name, email: user.email })
        .from(user)
        .where(inArray(user.id, wsUserIds))
    : [];

  const workspaceMembers = wsUsers.map((u) => ({
    userId: u.id,
    name: u.name,
    email: u.email,
  }));

  return (
    <SpaceMembersManager
      members={members}
      spaceId={spaceId}
      workspaceId={workspaceId}
      workspaceMembers={workspaceMembers}
    />
  );
}
