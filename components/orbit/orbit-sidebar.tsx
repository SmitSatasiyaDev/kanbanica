"use client";

import {
  ArrowLeftIcon,
  BookOpenIcon,
  BuildingsIcon,
  ChartBarIcon,
  EnvelopeIcon,
  GearSixIcon,
  LifebuoyIcon,
  ListIcon,
  PlugsIcon,
  ScrollIcon,
  SignOutIcon,
  SquaresFourIcon,
  StackIcon,
  UsersIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ComponentType, useState } from "react";
import { PRODUCT_NAME } from "@/config/platform";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import { isOrbitNavActive, ORBIT_NAV, type OrbitNavIcon } from "./orbit-nav";

const ICONS: Record<OrbitNavIcon, ComponentType<{ className?: string }>> = {
  overview: SquaresFourIcon,
  users: UsersIcon,
  workspaces: BuildingsIcon,
  tickets: LifebuoyIcon,
  help: BookOpenIcon,
  analytics: ChartBarIcon,
  audit: ScrollIcon,
  email: EnvelopeIcon,
  queues: StackIcon,
  integrations: PlugsIcon,
  settings: GearSixIcon,
};

// The rail is dark in both themes, so the focus ring uses a fixed light color
// rather than a theme token.
const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-inset";

interface OrbitSidebarProps {
  email?: string;
}

export function OrbitSidebar({ email }: OrbitSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  // No persistent sidebar below `lg` — this drawer mirrors the pattern in
  // components/workspace/workspace-shell.tsx (hamburger + slide-in + backdrop).
  const [mobileOpen, setMobileOpen] = useState(false);

  async function handleSignOut() {
    await authClient.signOut();
    router.push("/login");
  }

  return (
    <>
      {/* Mobile top bar — normal-flow sibling of <aside>, so the parent
          layout's `flex-col lg:flex-row` stacks it above <main> on small
          screens and it disappears entirely at `lg` (where the sidebar is
          static again). */}
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-950 px-3 text-slate-100 lg:hidden">
        <button
          aria-label="Open menu"
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800/60 hover:text-white",
            FOCUS_RING
          )}
          onClick={() => setMobileOpen(true)}
          type="button"
        >
          <ListIcon className="size-5" />
        </button>
        <span className="text-sm font-bold">Admin Console</span>
      </div>

      {mobileOpen && (
        <button
          aria-label="Close menu"
          className="fixed inset-0 z-20 border-0 bg-black/50 p-0 lg:hidden"
          onClick={() => setMobileOpen(false)}
          type="button"
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-30 flex w-60 shrink-0 flex-col border-r border-slate-800 bg-slate-950 text-slate-100 transition-transform duration-200 lg:static lg:h-full",
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        <div className="px-4 py-5 border-b border-slate-800 flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-linear-to-br from-emerald-400 to-emerald-600 shadow-md shadow-emerald-500/30">
            <svg
              aria-hidden="true"
              className="h-4 w-4 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
              />
            </svg>
          </div>
          <div>
            <div className="text-2xs font-semibold text-slate-500 uppercase tracking-wider">
              {PRODUCT_NAME}
            </div>
            <div className="text-sm font-bold leading-tight">Admin Console</div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-4">
          {/* Return to the normal Kanbanica app without signing out. */}
          <Link
            className={cn(
              "mb-2 flex items-center gap-3 rounded-md px-3 py-2 text-sm text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-white",
              FOCUS_RING
            )}
            href="/post-auth"
            onClick={() => setMobileOpen(false)}
          >
            <ArrowLeftIcon className="w-4 h-4 shrink-0" />
            Back to app
          </Link>
          {ORBIT_NAV.map((group, index) => (
            <div className="space-y-0.5" key={group.label ?? `group-${index}`}>
              {group.label ? (
                <p className="text-2xs font-semibold uppercase tracking-wider text-slate-500 px-3 pt-4 pb-1">
                  {group.label}
                </p>
              ) : null}
              {group.items.map((item) => {
                const Icon = ICONS[item.icon];
                const isActive = isOrbitNavActive(pathname, item.href);
                return (
                  <Link
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "relative flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-colors",
                      FOCUS_RING,
                      isActive
                        ? "bg-emerald-500/10 text-emerald-300 font-medium"
                        : "text-slate-400 hover:bg-slate-800/60 hover:text-white"
                    )}
                    href={item.href}
                    key={item.href}
                    onClick={() => setMobileOpen(false)}
                  >
                    {isActive ? (
                      <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-emerald-400" />
                    ) : null}
                    <Icon
                      className={cn(
                        "w-4 h-4 shrink-0",
                        isActive && "text-emerald-400"
                      )}
                    />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="px-2 py-4 border-t border-slate-800 space-y-2">
          {email ? (
            <div className="px-3 text-xs text-slate-500 truncate" title={email}>
              {email}
            </div>
          ) : null}
          <button
            className={cn(
              "flex w-full items-center gap-3 px-3 py-2 rounded-md text-sm text-slate-400 hover:bg-red-500/10 hover:text-red-400 transition-colors",
              FOCUS_RING
            )}
            onClick={handleSignOut}
            type="button"
          >
            <SignOutIcon className="w-4 h-4 shrink-0" />
            Sign out
          </button>
        </div>
      </aside>
    </>
  );
}
