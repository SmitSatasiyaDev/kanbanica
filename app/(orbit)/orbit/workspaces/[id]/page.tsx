import { OrbitWorkspaceDetail } from "@/components/orbit/workspaces/orbit-workspace-detail";
import { requireAdmin } from "@/lib/authz";

export const metadata = {
  title: "Workspace",
};

export default async function OrbitWorkspaceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();
  const { id } = await params;

  return <OrbitWorkspaceDetail id={id} />;
}
