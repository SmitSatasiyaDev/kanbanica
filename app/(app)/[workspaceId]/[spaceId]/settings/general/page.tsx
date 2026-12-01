import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SpaceGeneralSettingsForm } from "@/components/space/space-general-settings-form";
import { space } from "@/db/schema";
import { db } from "@/lib/db";
import { requireSpaceSettingsPage } from "@/lib/page-guards";
import { spaceSettingsTitle } from "@/lib/page-metadata";
import { getWorkspaceMembership } from "@/lib/permissions";

interface PageProps {
  params: Promise<{ workspaceId: string; spaceId: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { spaceId, workspaceId } = await params;
  const title = await spaceSettingsTitle(workspaceId, spaceId);
  return { title: title ?? "Project Settings" };
}

export default async function SpaceGeneralSettingsPage({ params }: PageProps) {
  const { workspaceId, spaceId } = await params;
  const { userId } = await requireSpaceSettingsPage(workspaceId, spaceId);

  const [s] = await db
    .select({
      name: space.name,
      color: space.color,
      logoEmoji: space.logoEmoji,
      isPrivate: space.isPrivate,
      isArchived: space.isArchived,
    })
    .from(space)
    .where(and(eq(space.id, spaceId), eq(space.workspaceId, workspaceId)));
  if (!s) {
    notFound();
  }

  const wm = await getWorkspaceMembership(userId, workspaceId);
  if (!wm) {
    notFound();
  }
  const isAdmin = wm.role === "OWNER" || wm.role === "ADMIN";

  return (
    <SpaceGeneralSettingsForm
      isAdmin={isAdmin}
      isArchived={s.isArchived}
      isPrivate={s.isPrivate}
      spaceColor={s.color}
      spaceId={spaceId}
      spaceLogoEmoji={s.logoEmoji}
      spaceName={s.name}
      workspaceId={workspaceId}
    />
  );
}
