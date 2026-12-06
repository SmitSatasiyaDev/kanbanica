export type OrbitNavIcon =
  | "overview"
  | "users"
  | "workspaces"
  | "tickets"
  | "help"
  | "analytics"
  | "audit"
  | "email"
  | "queues"
  | "integrations"
  | "settings";

export type OrbitNavItem = {
  href: string;
  label: string;
  icon: OrbitNavIcon;
};

export type OrbitNavGroup = {
  label: string | null;
  items: readonly OrbitNavItem[];
};

export const ORBIT_NAV: readonly OrbitNavGroup[] = [
  {
    label: null,
    items: [{ href: "/orbit", label: "Overview", icon: "overview" }],
  },
  {
    label: "People",
    items: [
      { href: "/orbit/users", label: "Users", icon: "users" },
      { href: "/orbit/workspaces", label: "Workspaces", icon: "workspaces" },
    ],
  },
  {
    label: "Support",
    items: [
      { href: "/orbit/tickets", label: "Tickets", icon: "tickets" },
      { href: "/orbit/help-center", label: "Help center", icon: "help" },
    ],
  },
  {
    label: "Insights",
    items: [
      { href: "/orbit/analytics", label: "Analytics", icon: "analytics" },
      { href: "/orbit/audit-log", label: "Audit log", icon: "audit" },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/orbit/email", label: "Email", icon: "email" },
      { href: "/orbit/queues", label: "Queues", icon: "queues" },
      {
        href: "/orbit/integrations",
        label: "Integrations",
        icon: "integrations",
      },
      { href: "/orbit/settings", label: "Settings", icon: "settings" },
    ],
  },
];

/**
 * `/orbit` is active only on the exact path (every Orbit page lives under it).
 * Any other item is active on its own path and on anything below it, matched
 * on a segment boundary so `/orbit/users` does not light up `/orbit/usersx`.
 */
export function isOrbitNavActive(pathname: string, href: string): boolean {
  if (href === "/orbit") {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}
