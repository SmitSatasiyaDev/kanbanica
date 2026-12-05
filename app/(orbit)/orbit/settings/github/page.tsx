import { ArrowLeftIcon } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { OrbitPageHeader } from "@/components/admin/orbit-page-header";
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
      <Link
        className="-ml-3 mb-4 inline-flex items-center gap-3 rounded-md px-3 py-2 text-sm text-base-content/60 transition-colors hover:bg-base-200 hover:text-base-content"
        href="/orbit/settings"
      >
        <ArrowLeftIcon className="size-4 shrink-0" />
        Back to Settings
      </Link>
      <OrbitPageHeader
        description="Let workspaces connect GitHub repositories to link pull requests and branches to cards. Changes apply immediately."
        eyebrow="Settings"
        title="GitHub webhooks"
      />
      <div className="max-w-5xl">
        <GithubWebhooksSettingsForm initial={settings.github} />
      </div>
    </div>
  );
}
