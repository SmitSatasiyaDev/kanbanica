import { OrbitBackLink } from "@/components/orbit/orbit-back-link";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { McpSettingsForm } from "@/components/orbit/settings/mcp-settings-form";
import { requireAdmin } from "@/lib/authz";
import { getIntegrationSettingsSummary } from "@/lib/integration-settings";

export const metadata = {
  title: "API access (MCP)",
};

// Settings queried here must be per-request, not build-time.
export const dynamic = "force-dynamic";

export default async function OrbitMcpSettingsPage() {
  await requireAdmin();
  const settings = await getIntegrationSettingsSummary();

  return (
    <div>
      <div className="-ml-3 mb-2">
        <OrbitBackLink href="/orbit/settings">Back to settings</OrbitBackLink>
      </div>
      <OrbitPageHeader
        description="Let users connect tools such as Claude Code with personal API tokens. Changes apply immediately."
        eyebrow="System"
        title="API access (MCP)"
      />
      <div className="max-w-5xl">
        <McpSettingsForm initial={settings.mcp} />
      </div>
    </div>
  );
}
