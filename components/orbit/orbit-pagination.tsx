import Link from "next/link";
import { Button } from "@/components/ui/button";

// `onPageChange` carries a function, so only a client module can pass it. A
// server page passes `hrefFor` (a function of the page number, called while
// rendering) and keeps the page in the URL.
type OrbitPaginationProps = {
  page: number;
  totalPages: number;
} & (
  | { onPageChange: (page: number) => void }
  | { hrefFor: (page: number) => string }
);

/**
 * Keeps a requested page inside 1..totalPages. A stale `?page=9` on a list
 * that now has 3 pages shows the last page instead of a Previous link that
 * points past the end.
 */
export function clampPage(page: number, totalPages: number): number {
  if (!Number.isFinite(page)) {
    return 1;
  }
  return Math.min(Math.max(Math.trunc(page), 1), Math.max(totalPages, 1));
}

/**
 * Previous / "Page N of M" / Next. Pass `onPageChange` for client state, or
 * `hrefFor` to render links (server pages that keep the page in the URL).
 * Renders nothing when there is only one page.
 */
export function OrbitPagination(props: OrbitPaginationProps) {
  const { totalPages } = props;
  if (totalPages <= 1) {
    return null;
  }

  const page = clampPage(props.page, totalPages);
  const hasPrevious = page > 1;
  const hasNext = page < totalPages;

  function control(label: string, target: number, enabled: boolean) {
    if ("hrefFor" in props) {
      if (!enabled) {
        return (
          <Button disabled size="sm" type="button" variant="outline">
            {label}
          </Button>
        );
      }
      return (
        <Button asChild size="sm" variant="outline">
          <Link href={props.hrefFor(target)}>{label}</Link>
        </Button>
      );
    }
    return (
      <Button
        disabled={!enabled}
        onClick={() => props.onPageChange(target)}
        size="sm"
        type="button"
        variant="outline"
      >
        {label}
      </Button>
    );
  }

  return (
    <nav
      aria-label="Pagination"
      className="mt-4 flex items-center justify-between gap-3"
    >
      {control("Previous", page - 1, hasPrevious)}
      <span
        aria-atomic="true"
        aria-live="polite"
        className="text-base-content/60 text-sm"
      >
        Page {page} of {totalPages}
      </span>
      {control("Next", page + 1, hasNext)}
    </nav>
  );
}
