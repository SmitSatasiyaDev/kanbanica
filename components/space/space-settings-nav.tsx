"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

interface SpaceSettingsNavProps {
  spaceId: string;
  workspaceId: string;
}

const NAV_ITEMS = [
  { label: "General", path: "general" },
  { label: "Members", path: "members" },
  { label: "Sprints", path: "sprints" },
  { label: "Custom Fields", path: "custom-fields" },
  { label: "Card templates", path: "card-templates" },
];

export function SpaceSettingsNav({
  workspaceId,
  spaceId,
}: SpaceSettingsNavProps) {
  const pathname = usePathname();
  const base = `/${workspaceId}/${spaceId}/settings`;

  return (
    <nav className="flex gap-1 overflow-x-auto overflow-y-hidden border-b mb-6">
      {NAV_ITEMS.map((item) => {
        const href = `${base}/${item.path}`;
        const active = pathname === href;
        return (
          <Link
            className={cn(
              "shrink-0 whitespace-nowrap px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors",
              active
                ? "border-primary text-base-content"
                : "border-transparent text-base-content/60 hover:text-base-content"
            )}
            href={href}
            key={item.path}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
