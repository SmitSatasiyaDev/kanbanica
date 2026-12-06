import { OrbitTicketDetail } from "@/components/orbit/support/orbit-ticket-detail";
import { requireAdmin } from "@/lib/authz";

export const metadata = {
  title: "Ticket",
};

export default async function OrbitTicketPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();
  const { id } = await params;

  return <OrbitTicketDetail id={id} />;
}
