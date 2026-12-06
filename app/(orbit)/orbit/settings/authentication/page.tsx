import { OrbitBackLink } from "@/components/orbit/orbit-back-link";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { PasswordSignupSettingsForm } from "@/components/orbit/settings/password-signup-settings-form";
import { requireAdmin } from "@/lib/authz";
import { getIntegrationSettingsSummary } from "@/lib/integration-settings";

export const metadata = {
  title: "Authentication settings",
};

// Settings queried here must be per-request, not build-time.
export const dynamic = "force-dynamic";

export default async function OrbitAuthenticationSettingsPage() {
  await requireAdmin();
  const settings = await getIntegrationSettingsSummary();

  return (
    <div>
      <div className="-ml-3 mb-2">
        <OrbitBackLink href="/orbit/settings">Back to settings</OrbitBackLink>
      </div>
      <OrbitPageHeader
        description="Control who can create an account on this instance."
        eyebrow="System"
        title="Authentication"
      />
      <div className="max-w-5xl">
        <PasswordSignupSettingsForm initial={settings.auth} />
      </div>
    </div>
  );
}
