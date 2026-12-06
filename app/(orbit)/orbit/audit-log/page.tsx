// SWAP(task-2): import OrbitPageHeader from "@/components/orbit/orbit-page-header".
import { OrbitPageHeader } from "@/components/admin/orbit-page-header";
import { OrbitAuditLog } from "@/components/orbit/audit-log/orbit-audit-log";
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
        eyebrow="Admin"
        title="Audit log"
      />
      <OrbitAuditLog timeZone={timeZone} />
    </div>
  );
}
