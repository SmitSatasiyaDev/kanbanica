import { ArrowLeftIcon } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * The one back link in Orbit: a ghost button with an arrow. The Button
 * primitive carries the keyboard focus ring, so every page tabs the same way.
 */
export function OrbitBackLink({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}) {
  return (
    <Button asChild size="sm" variant="ghost">
      <Link href={href}>
        <ArrowLeftIcon data-icon="inline-start" />
        {children}
      </Link>
    </Button>
  );
}
