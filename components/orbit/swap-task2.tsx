// SWAP(task-2): temporary stand-ins for the Orbit shell pieces Task 2 builds.
// Task 4's files import these from here. When Task 2 merges, change the three
// imports (users/page.tsx, users/[id]/page.tsx) to
//   @/components/orbit/orbit-page-header   (OrbitPageHeader)
//   @/components/orbit/orbit-pagination    (OrbitPagination)
// and delete this file.
import Link from "next/link";
import { Button } from "@/components/ui/button";

// SWAP(task-2): the header moves to @/components/orbit/orbit-page-header.
export { OrbitPageHeader } from "@/components/admin/orbit-page-header";

// SWAP(task-2): published signature of Task 2's OrbitPagination.
type PaginationProps = { page: number; totalPages: number } & (
  | { onPageChange: (page: number) => void }
  | { hrefFor: (page: number) => string }
);

export function OrbitPagination(props: PaginationProps) {
  const { page, totalPages } = props;
  if (totalPages <= 1) {
    return null;
  }
  const hrefFor = "hrefFor" in props ? props.hrefFor : null;

  function step(target: number, label: string, disabled: boolean) {
    if (hrefFor) {
      return (
        <Button asChild disabled={disabled} size="sm" variant="outline">
          <Link href={hrefFor(target)}>{label}</Link>
        </Button>
      );
    }
    return (
      <Button
        disabled={disabled}
        onClick={() =>
          "onPageChange" in props ? props.onPageChange(target) : undefined
        }
        size="sm"
        variant="outline"
      >
        {label}
      </Button>
    );
  }

  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between gap-3"
    >
      {step(page - 1, "Previous", page <= 1)}
      <span className="text-base-content/60 text-sm">
        Page {page} of {totalPages}
      </span>
      {step(page + 1, "Next", page >= totalPages)}
    </nav>
  );
}
