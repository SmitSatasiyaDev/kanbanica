import Link from "next/link";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { PRODUCT_NAME } from "@/config/platform";

const navLinks = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/dashboard/profile", label: "Profile" },
];

export function AppShell({
  children,
  email,
  isAdmin = false,
}: {
  children: ReactNode;
  email: string;
  isAdmin?: boolean;
}) {
  return (
    <div className="min-h-screen bg-page text-base-content">
      <header className="border-b border-base-300 bg-base-100/85 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:gap-6 sm:px-6">
          <Link className="flex items-center gap-3" href="/dashboard">
            <span className="grid size-9 place-items-center rounded-none bg-primary font-black text-primary-content text-xs">
              KR
            </span>
            <span className="font-black tracking-normal">{PRODUCT_NAME}</span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {navLinks.map((link) => (
              <Link
                className="rounded-none px-3 py-2 text-xs font-semibold uppercase tracking-ui text-base-content/60 hover:bg-base-200 hover:text-base-content"
                href={link.href}
                key={link.href}
              >
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            {/* From md up only: below md the link sits in the nav row under the
                header, so it is not shown twice and the header fits at 390. */}
            {isAdmin && (
              <Button
                asChild
                className="hidden md:inline-flex"
                size="sm"
                variant="outline"
              >
                <Link href="/orbit">Admin Console</Link>
              </Button>
            )}
            <span className="hidden max-w-56 truncate text-base-content/60 text-sm sm:block">
              {email}
            </span>
            <form action={logoutAction}>
              <Button size="sm" type="submit" variant="secondary">
                Sign out
              </Button>
            </form>
          </div>
        </div>

        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-3 md:hidden">
          {navLinks.map((link) => (
            <Link
              className="rounded-none px-3 py-2 text-xs font-semibold uppercase tracking-ui text-base-content/60 hover:bg-base-200 hover:text-base-content"
              href={link.href}
              key={link.href}
            >
              {link.label}
            </Link>
          ))}
          {isAdmin && (
            <Link
              className="rounded-none px-3 py-2 text-xs font-semibold uppercase tracking-ui text-base-content/60 hover:bg-base-200 hover:text-base-content"
              href="/orbit"
            >
              Admin Console
            </Link>
          )}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
