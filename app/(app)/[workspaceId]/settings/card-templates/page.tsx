import { notFound } from "next/navigation";
import { CardTemplatesSettings } from "@/components/workspace/card-templates-settings";
import { PRODUCT_NAME } from "@/config/platform";
import { requireWorkspaceAdminPage } from "@/lib/page-guards";
import { webActor } from "@/lib/services/actor";
import { listCardTemplates } from "@/lib/services/card-template-service";
import { queryFieldDefinitions } from "@/lib/services/custom-field-service";

interface CardTemplatesSettingsPageProps {
  params: Promise<{ workspaceId: string }>;
}

export const metadata = { title: `Card templates — ${PRODUCT_NAME}` };

export default async function CardTemplatesSettingsPage({
  params,
}: CardTemplatesSettingsPageProps) {
  const { workspaceId } = await params;
  const { session } = await requireWorkspaceAdminPage(workspaceId);

  // Workspace templates can require workspace-wide custom fields only.
  const [result, fields] = await Promise.all([
    listCardTemplates(webActor(session), { workspaceId }),
    queryFieldDefinitions(workspaceId, null, null),
  ]);
  if ("error" in result) {
    notFound();
  }

  return (
    <CardTemplatesSettings
      customFields={fields.map((field) => ({ id: field.id, name: field.name }))}
      initialTemplates={result.templates}
      workspaceId={workspaceId}
    />
  );
}
