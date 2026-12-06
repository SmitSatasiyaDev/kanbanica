"use client";

// SWAP(task-2): stand-ins for the shared Orbit client pieces that Task 2
// publishes. Delete this file once Task 2 has merged, and point the imports in
// orbit-audit-log.tsx at the real modules:
//   OrbitFetchError, orbitFetcher  -> @/components/orbit/orbit-fetcher
//   OrbitLoadError                 -> @/components/orbit/orbit-load-error
//   OrbitPagination                -> @/components/orbit/orbit-pagination
// The signatures follow the plan's "Interfaces" for Task 2.

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export class OrbitFetchError extends Error {
  status: number;

  constructor(status: number) {
    super(`Request failed with status ${status}`);
    this.name = "OrbitFetchError";
    this.status = status;
  }
}

export async function orbitFetcher<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new OrbitFetchError(res.status);
  }
  return (await res.json()) as T;
}

function orbitLoadErrorMessage(error: unknown): string {
  if (error instanceof OrbitFetchError) {
    if (error.status === 401 || error.status === 403) {
      return "Your admin access ended. Reload the page to sign in again.";
    }
    if (error.status === 404) {
      return "Not found.";
    }
  }
  return "Couldn't load this page. Try again.";
}

export function OrbitLoadError({ error }: { error: unknown }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{orbitLoadErrorMessage(error)}</AlertDescription>
      <div className="mt-2">
        <Button
          onClick={() => window.location.reload()}
          size="sm"
          type="button"
          variant="outline"
        >
          Reload
        </Button>
      </div>
    </Alert>
  );
}

export function OrbitPagination({
  page,
  totalPages,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}) {
  if (totalPages <= 1) {
    return null;
  }
  return (
    <div className="flex items-center gap-3">
      <Button
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        size="sm"
        type="button"
        variant="outline"
      >
        Previous
      </Button>
      <span className="text-base-content/60 text-sm">
        Page {page} of {totalPages}
      </span>
      <Button
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
        size="sm"
        type="button"
        variant="outline"
      >
        Next
      </Button>
    </div>
  );
}
