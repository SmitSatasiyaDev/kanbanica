import { OrbitBackLink } from "@/components/orbit/orbit-back-link";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { NotificationEmailSettingsForm } from "@/components/orbit/settings/notification-email-settings-form";
import { requireAdmin } from "@/lib/authz";
import { getIntegrationSettingsSummary } from "@/lib/integration-settings";

export const metadata = {
  title: "Notification settings",
};

// Settings queried here must be per-request, not build-time.
export const dynamic = "force-dynamic";

export default async function OrbitNotificationSettingsPage() {
  await requireAdmin();
  const settings = await getIntegrationSettingsSummary();

  return (
    <div>
      <div className="-ml-3 mb-2">
        <OrbitBackLink href="/orbit/settings">Back to settings</OrbitBackLink>
      </div>
      <OrbitPageHeader
        description="Platform-wide notification controls. Changes apply immediately to every workspace."
        eyebrow="System"
        title="Notifications"
      />
      <div className="max-w-5xl">
        <NotificationEmailSettingsForm initial={settings.notifications} />
      </div>
    </div>
  );
}
