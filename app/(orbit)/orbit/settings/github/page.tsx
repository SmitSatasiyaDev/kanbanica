import { OrbitBackLink } from "@/components/orbit/orbit-back-link";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { GithubWebhooksSettingsForm } from "@/components/orbit/settings/github-webhooks-settings-form";
import { requireAdmin } from "@/lib/authz";
import { getIntegrationSettingsSummary } from "@/lib/integration-settings";

export const metadata = {
  title: "GitHub webhooks",
};

// Settings queried here must be per-request, not build-time.
export const dynamic = "force-dynamic";

export default async function OrbitGithubSettingsPage() {
  await requireAdmin();
  const settings = await getIntegrationSettingsSummary();

  return (
    <div>
      <div className="-ml-3 mb-2">
        <OrbitBackLink href="/orbit/settings">Back to settings</OrbitBackLink>
      </div>
      <OrbitPageHeader
        description="Let workspaces connect GitHub repositories to link pull requests and branches to cards. Changes apply immediately."
        eyebrow="System"
        title="GitHub webhooks"
      />
      <div className="max-w-5xl">
        <GithubWebhooksSettingsForm initial={settings.github} />
      </div>
    </div>
  );
}
