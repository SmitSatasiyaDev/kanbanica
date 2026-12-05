import { and, asc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { list, space } from "@/db/schema";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { spacePageTitle } from "@/lib/page-metadata";
import {
  canAccessSpace,
  getSpacePermission,
  getWorkspaceMembership,
} from "@/lib/permissions";
import { loadStatusCopySources } from "@/lib/status-copy-sources";
import { EmptySpace } from "./_components/empty-space";

interface SpacePageProps {
  params: Promise<{ workspaceId: string; spaceId: string }>;
}

export async function generateMetadata({
  params,
}: SpacePageProps): Promise<Metadata> {
  const { workspaceId, spaceId } = await params;
  return { title: (await spacePageTitle(workspaceId, spaceId)) ?? "Space" };
}

export default async function SpacePage({ params }: SpacePageProps) {
  const { workspaceId, spaceId } = await params;

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }

  const [membership, accessible] = await Promise.all([
    getWorkspaceMembership(session.user.id, workspaceId),
    canAccessSpace(session.user.id, workspaceId, spaceId),
  ]);
  if (!membership || !accessible) {
    notFound();
  }

  const [currentSpace, firstList] = await Promise.all([
    db
      .select({
        id: space.id,
        name: space.name,
        color: space.color,
        logoEmoji: space.logoEmoji,
      })
      .from(space)
      .where(eq(space.id, spaceId))
      .limit(1)
      .then((r) => r[0] ?? null),
    db
      .select({ id: list.id })
      .from(list)
      .where(and(eq(list.spaceId, spaceId), eq(list.isArchived, false)))
      .orderBy(asc(list.createdAt))
      .limit(1)
      .then((r) => r[0] ?? null),
  ]);

  if (!currentSpace) {
    notFound();
  }
  if (firstList) {
    redirect(`/${workspaceId}/${spaceId}/list/${firstList.id}`);
  }

  const isAdminOrOwner =
    membership.role === "OWNER" || membership.role === "ADMIN";
  const canManage = isAdminOrOwner
    ? true
    : (await getSpacePermission(session.user.id, workspaceId, spaceId)) ===
      "full_access";

  // Only a user who can create a list needs the Copy from choices.
  const copySources = canManage
    ? await loadStatusCopySources(session.user.id, workspaceId)
    : [];

  return (
    <EmptySpace
      canManage={canManage}
      copySources={copySources}
      space={currentSpace}
      workspaceId={workspaceId}
    />
  );
}
