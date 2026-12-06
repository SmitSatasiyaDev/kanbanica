import Link from "next/link";
import { Button } from "@/components/ui/button";

type OrbitPaginationProps = {
  page: number;
  totalPages: number;
} & (
  | { onPageChange: (page: number) => void }
  | { hrefFor: (page: number) => string }
);

/**
 * Previous / "Page N of M" / Next. Pass `onPageChange` for client state, or
 * `hrefFor` to render links (server pages that keep the page in the URL).
 * Renders nothing when there is only one page.
 */
export function OrbitPagination(props: OrbitPaginationProps) {
  const { page, totalPages } = props;
  if (totalPages <= 1) {
    return null;
  }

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
      <span className="text-base-content/60 text-sm">
        Page {page} of {totalPages}
      </span>
      {control("Next", page + 1, hasNext)}
    </nav>
  );
}
