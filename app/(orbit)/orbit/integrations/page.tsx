import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { IntegrationsConsole } from "@/components/orbit/integrations/integrations-console";
import { isGoogleOAuthLive } from "@/lib/auth";
import { requireAdmin } from "@/lib/authz";
import {
  getIntegrationSettingsSummary,
  isGoogleOAuthConfigured,
  isSmtpConfigured,
  isStorageConfiguredViaS3,
  isWebPushConfigured,
} from "@/lib/integration-settings";

export const metadata = {
  title: "Integrations",
};

// Settings queried here must be per-request, not build-time.
export const dynamic = "force-dynamic";

export default async function OrbitIntegrationsPage() {
  await requireAdmin();
  const [
    settings,
    googleOAuthLive,
    googleResolvedConfigured,
    smtpResolvedConfigured,
    storageResolvedConfiguredViaS3,
    webPushResolvedConfigured,
  ] = await Promise.all([
    getIntegrationSettingsSummary(),
    isGoogleOAuthLive(),
    isGoogleOAuthConfigured(),
    isSmtpConfigured(),
    isStorageConfiguredViaS3(),
    isWebPushConfigured(),
  ]);

  return (
    <div>
      <OrbitPageHeader
        description="Optional — the app works without any of these. Configure what you need here instead of editing .env; everything below applies live except Google OAuth, which needs a restart."
        eyebrow="System"
        title="Integrations"
      />
      <div className="max-w-5xl">
        <IntegrationsConsole
          googleOAuthLive={googleOAuthLive}
          googleResolvedConfigured={googleResolvedConfigured}
          settings={settings}
          smtpResolvedConfigured={smtpResolvedConfigured}
          storageResolvedConfiguredViaS3={storageResolvedConfiguredViaS3}
          webPushResolvedConfigured={webPushResolvedConfigured}
        />
      </div>
    </div>
  );
}
