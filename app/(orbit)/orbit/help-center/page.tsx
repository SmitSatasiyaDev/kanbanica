import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { OrbitHelpCenter } from "@/components/orbit/support/orbit-help-center";
import { requireAdmin } from "@/lib/authz";

export const metadata = {
  title: "Help center",
};

export default async function OrbitHelpCenterPage() {
  await requireAdmin();

  return (
    <div>
      <OrbitPageHeader
        description="Articles shown in the in-app help center."
        eyebrow="Support"
        title="Help center"
      />
      <OrbitHelpCenter />
    </div>
  );
}
