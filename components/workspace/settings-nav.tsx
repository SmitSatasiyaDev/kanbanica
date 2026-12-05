"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

interface SettingsNavProps {
  isOwner: boolean;
  /** Agents are managed over MCP, so the item only shows while MCP is on. */
  showAgents: boolean;
  /** GitHub is connected from here, so the item only shows while the platform
   * switch for GitHub webhooks is on. */
  showIntegrations: boolean;
  workspaceId: string;
}

export function SettingsNav({
  workspaceId,
  isOwner,
  showAgents,
  showIntegrations,
}: SettingsNavProps) {
  const pathname = usePathname();
  const activeRef = useRef<HTMLAnchorElement>(null);

  // On a narrow screen the items scroll sideways, so the current page's tab is
  // brought into view (the strip only, never the page).
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the path changes, which moves the active ref
  useEffect(() => {
    const active = activeRef.current;
    const strip = active?.parentElement;
    if (!(active && strip) || strip.scrollWidth <= strip.clientWidth) {
      return;
    }
    const offset =
      active.getBoundingClientRect().left - strip.getBoundingClientRect().left;
    strip.scrollLeft += offset - (strip.clientWidth - active.offsetWidth) / 2;
  }, [pathname]);

  const items = [
    { label: "General", href: `/${workspaceId}/settings/general` },
    { label: "Members", href: `/${workspaceId}/settings/members` },
    { label: "Limits", href: `/${workspaceId}/settings/limits` },
    {
      label: "Card templates",
      href: `/${workspaceId}/settings/card-templates`,
    },
    ...(showAgents
      ? [{ label: "Agents", href: `/${workspaceId}/settings/agents` }]
      : []),
    ...(showIntegrations
      ? [
          {
            label: "Integrations",
            href: `/${workspaceId}/settings/integrations`,
          },
        ]
      : []),
    ...(isOwner
      ? [{ label: "Security", href: `/${workspaceId}/settings/security` }]
      : []),
  ];

  return (
    <nav className="flex gap-1 overflow-x-auto overflow-y-hidden md:sticky md:top-6 md:w-[200px] md:shrink-0 md:flex-col md:self-start md:overflow-visible">
      {items.map((item) => (
        <Link
          aria-current={pathname === item.href ? "page" : undefined}
          className={cn(
            "shrink-0 whitespace-nowrap rounded-md px-3 py-2 text-sm transition-colors",
            pathname === item.href
              ? "bg-base-200 font-medium text-base-content"
              : "text-base-content/60 hover:bg-base-200 hover:text-base-content"
          )}
          href={item.href}
          key={item.href}
          ref={pathname === item.href ? activeRef : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
