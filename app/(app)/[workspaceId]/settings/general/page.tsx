import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { CardKeyPrefixForm } from "@/components/workspace/card-key-prefix-form";
import { GeneralSettingsForm } from "@/components/workspace/general-settings-form";
import { PRODUCT_NAME } from "@/config/platform";
import { workspace } from "@/db/schema";
import { db } from "@/lib/db";
import { requireWorkspaceAdminPage } from "@/lib/page-guards";

interface GeneralSettingsPageProps {
  params: Promise<{ workspaceId: string }>;
}

export const metadata = { title: `General Settings — ${PRODUCT_NAME}` };

export default async function GeneralSettingsPage({
  params,
}: GeneralSettingsPageProps) {
  const { workspaceId } = await params;
  await requireWorkspaceAdminPage(workspaceId);

  const [ws] = await db
    .select({
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      logoEmoji: workspace.logoEmoji,
      cardKeyPrefix: workspace.cardKeyPrefix,
    })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));

  if (!ws) {
    notFound();
  }

  const { cardKeyPrefix, ...general } = ws;

  return (
    <div className="space-y-6">
      <GeneralSettingsForm workspace={general} />
      <CardKeyPrefixForm
        initialPrefix={cardKeyPrefix}
        workspaceId={workspaceId}
      />
    </div>
  );
}
