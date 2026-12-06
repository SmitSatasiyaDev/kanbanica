import { OrbitWorkspacesList } from "@/components/orbit/workspaces/orbit-workspaces-list";
import { requireAdmin } from "@/lib/authz";

export const metadata = {
  title: "Workspaces",
};

export default async function OrbitWorkspacesPage() {
  await requireAdmin();

  return <OrbitWorkspacesList />;
}
