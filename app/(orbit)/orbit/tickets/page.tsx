import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { OrbitTicketsList } from "@/components/orbit/support/orbit-tickets-list";
import { requireAdmin } from "@/lib/authz";

export const metadata = {
  title: "Support tickets",
};

export default async function OrbitTicketsPage() {
  await requireAdmin();

  return (
    <div>
      <OrbitPageHeader
        description="Requests from users."
        eyebrow="Support"
        title="Support tickets"
      />
      <OrbitTicketsList />
    </div>
  );
}
