import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ListGeneralSettingsForm } from "@/components/list/list-general-settings-form";
import { list } from "@/db/schema";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  canManageListSettings,
  requireListSettingsPage,
} from "@/lib/page-guards";

interface PageProps {
  params: Promise<{ workspaceId: string; spaceId: string; listId: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { workspaceId, listId, spaceId } = await params;
  // generateMetadata runs outside the layout's guard, so only reveal the list
  // name to someone who may manage its settings.
  const session = await auth.api.getSession({ headers: await headers() });
  if (
    !(
      session &&
      (await canManageListSettings(session.user.id, workspaceId, spaceId))
    )
  ) {
    return { title: "List Settings" };
  }
  const row = await db
    .select({ name: list.name })
    .from(list)
    .where(and(eq(list.id, listId), eq(list.spaceId, spaceId)))
    .limit(1)
    .then((r) => r[0]);
  if (!row) {
    return { title: "List Settings" };
  }
  return { title: `${row.name} · Settings` };
}

export default async function ListGeneralSettingsPage({ params }: PageProps) {
  const { workspaceId, spaceId, listId } = await params;
  await requireListSettingsPage(workspaceId, spaceId, listId);

  const [l] = await db
    .select({
      name: list.name,
      color: list.color,
      description: list.description,
    })
    .from(list)
    .where(and(eq(list.id, listId), eq(list.spaceId, spaceId)));
  if (!l) {
    notFound();
  }

  return (
    <ListGeneralSettingsForm
      initialColor={l.color}
      initialDescription={l.description}
      initialName={l.name}
      listId={listId}
      spaceId={spaceId}
      workspaceId={workspaceId}
    />
  );
}
