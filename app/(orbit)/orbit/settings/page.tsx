import {
  BellIcon,
  GithubLogoIcon,
  PlugsConnectedIcon,
  UserPlusIcon,
} from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireAdmin } from "@/lib/authz";

export const metadata = {
  title: "Settings",
};

const SETTINGS_SECTIONS = [
  {
    href: "/orbit/settings/authentication",
    title: "Authentication",
    description: "Who can create an account on this instance.",
    icon: UserPlusIcon,
  },
  {
    href: "/orbit/settings/notifications",
    title: "Notifications",
    description:
      "Platform-wide notification controls, such as notification emails.",
    icon: BellIcon,
  },
  {
    href: "/orbit/settings/mcp",
    title: "API access (MCP)",
    description:
      "Let users connect tools like Claude Code with personal API tokens.",
    icon: PlugsConnectedIcon,
  },
  {
    href: "/orbit/settings/github",
    title: "GitHub webhooks",
    description:
      "Let workspaces connect GitHub repositories to link pull requests and branches to cards.",
    icon: GithubLogoIcon,
  },
];

export default async function OrbitSettingsPage() {
  await requireAdmin();
  return (
    <div>
      <OrbitPageHeader
        description="Platform-wide settings."
        eyebrow="System"
        title="Settings"
      />
      <div className="grid max-w-5xl gap-4 md:grid-cols-2">
        {SETTINGS_SECTIONS.map((section) => {
          const Icon = section.icon;
          return (
            <Link href={section.href} key={section.href}>
              <Card className="h-full transition-colors hover:bg-base-200/50">
                <CardHeader>
                  <div className="flex items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-base-200">
                      <Icon className="size-4.5" />
                    </span>
                    <div className="min-w-0">
                      <CardTitle>{section.title}</CardTitle>
                      <CardDescription>{section.description}</CardDescription>
                    </div>
                  </div>
                </CardHeader>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
