import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { ListStatusesSettings } from "@/components/list/list-statuses-settings";
import { list, listStatus } from "@/db/schema";
import { db } from "@/lib/db";
import { requireListSettingsPage } from "@/lib/page-guards";

interface PageProps {
  params: Promise<{ workspaceId: string; spaceId: string; listId: string }>;
}

export default async function ListStatusesSettingsPage({ params }: PageProps) {
  const { workspaceId, spaceId, listId } = await params;
  await requireListSettingsPage(workspaceId, spaceId, listId);

  const [l] = await db
    .select({ id: list.id })
    .from(list)
    .where(and(eq(list.id, listId), eq(list.spaceId, spaceId)));
  if (!l) {
    notFound();
  }

  const statuses = await db
    .select({
      id: listStatus.id,
      name: listStatus.name,
      color: listStatus.color,
      type: listStatus.type,
      dashboardCategory: listStatus.dashboardCategory,
      orderIndex: listStatus.orderIndex,
      role: listStatus.role,
    })
    .from(listStatus)
    .where(eq(listStatus.listId, listId))
    .orderBy(listStatus.orderIndex);

  return (
    <ListStatusesSettings
      initialStatuses={statuses}
      listId={listId}
      spaceId={spaceId}
      workspaceId={workspaceId}
    />
  );
}
