import { OrbitAuditLog } from "@/components/orbit/audit-log/orbit-audit-log";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { requireAdmin } from "@/lib/authz";
import { getUserTimezone } from "@/lib/user-timezone";

export const metadata = {
  title: "Audit log",
};

export default async function OrbitAuditLogPage() {
  const admin = await requireAdmin();
  const timeZone = await getUserTimezone(admin.user.id);

  return (
    <div>
      <OrbitPageHeader
        description="Admin and security events, newest first."
        eyebrow="Insights"
        title="Audit log"
      />
      <OrbitAuditLog timeZone={timeZone} />
    </div>
  );
}
