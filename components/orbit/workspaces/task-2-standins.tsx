"use client";

// SWAP(task-2): this whole file stands in for Task 2's shared Orbit pieces,
// coded against the plan's published signatures. After Task 2 merges, delete
// this file and import from "@/components/orbit/orbit-fetcher",
// "@/components/orbit/orbit-load-error" and "@/components/orbit/orbit-pagination"
// in orbit-workspaces-list.tsx and orbit-workspace-detail.tsx.

import { Alert } from "@/components/ui/alert";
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

export function orbitLoadErrorMessage(error: unknown): string {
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
    <Alert
      className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      variant="destructive"
    >
      <span>{orbitLoadErrorMessage(error)}</span>
      <Button
        onClick={() => window.location.reload()}
        size="sm"
        type="button"
        variant="outline"
      >
        Reload
      </Button>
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
