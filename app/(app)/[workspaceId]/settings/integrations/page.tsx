import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { GithubIntegrationSettings } from "@/components/workspace/github-integration-settings";
import { PRODUCT_NAME } from "@/config/platform";
import { workspace } from "@/db/schema";
import { db } from "@/lib/db";
import { isGithubWebhooksEnabled } from "@/lib/integration-settings";
import { requireWorkspaceAdminPage } from "@/lib/page-guards";
import { webActor } from "@/lib/services/actor";
import { listRepoBindings } from "@/lib/services/git-binding-service";

interface IntegrationsSettingsPageProps {
  params: Promise<{ workspaceId: string }>;
}

export const metadata = { title: `Integrations — ${PRODUCT_NAME}` };

export default async function IntegrationsSettingsPage({
  params,
}: IntegrationsSettingsPageProps) {
  const { workspaceId } = await params;
  const { session } = await requireWorkspaceAdminPage(workspaceId);

  // The page is hidden, not forbidden, while the platform switch is off.
  if (!(await isGithubWebhooksEnabled())) {
    notFound();
  }

  // The service, not the server action: an action is for client calls.
  const [result, [ws]] = await Promise.all([
    listRepoBindings(webActor(session), workspaceId),
    db
      .select({ cardKeyPrefix: workspace.cardKeyPrefix })
      .from(workspace)
      .where(eq(workspace.id, workspaceId)),
  ]);

  if (!ws || "error" in result) {
    notFound();
  }

  return (
    <GithubIntegrationSettings
      bindings={result.bindings}
      cardKeyPrefix={ws.cardKeyPrefix}
      now={new Date().toISOString()}
      workspaceId={workspaceId}
    />
  );
}
