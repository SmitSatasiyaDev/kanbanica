"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { orbitFetcher } from "@/components/orbit/orbit-fetcher";
import { OrbitLoadError } from "@/components/orbit/orbit-load-error";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { OrbitPagination } from "@/components/orbit/orbit-pagination";
import { OrbitTableScroll } from "@/components/orbit/orbit-table-scroll";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SearchInput } from "@/components/ui/search-input";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";
import { formatDateTime } from "@/lib/utils";

interface AdminWorkspace {
  createdAt: string;
  createdBy: string;
  id: string;
  name: string;
  ownerEmail: string | null;
  ownerName: string | null;
  slug: string;
  status: string;
}

interface WorkspacesResponse {
  page: number;
  pageSize: number;
  total: number;
  workspaces: AdminWorkspace[];
}

export function OrbitWorkspacesList() {
  const { query, setQuery, debouncedQuery } = useDebouncedSearch();
  const [page, setPage] = useState(1);
  // A new search starts at page 1. Adjusting state while rendering skips the
  // wasted fetch of the old page number that a reset effect would cause.
  const [pageSearch, setPageSearch] = useState(debouncedQuery);
  if (pageSearch !== debouncedQuery) {
    setPageSearch(debouncedQuery);
    setPage(1);
  }

  const params = new URLSearchParams({ page: String(page) });
  if (debouncedQuery) {
    params.set("search", debouncedQuery);
  }

  const { data, error, isLoading } = useSWR<WorkspacesResponse>(
    `/api/admin/workspaces?${params}`,
    orbitFetcher,
    { keepPreviousData: true }
  );
  const workspaces = data?.workspaces ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / (data?.pageSize ?? 50));

  return (
    <div>
      <OrbitPageHeader
        description="Every workspace on this instance."
        eyebrow="Admin"
        title="Workspaces"
      />

      <div className="space-y-6">
        <div className="sm:max-w-sm">
          <SearchInput
            aria-label="Search workspaces by name"
            onChange={(e) => setQuery(e.target.value)}
            onClear={() => setQuery("")}
            placeholder="Search by name…"
            value={query}
          />
        </div>

        {error ? (
          <OrbitLoadError error={error} />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Workspaces</CardTitle>
              <CardDescription>
                {total.toLocaleString()}{" "}
                {total === 1 ? "workspace" : "workspaces"}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <OrbitTableScroll label="Workspaces">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Owner</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Created</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading ? (
                      <TableRow>
                        <TableCell
                          className="py-6 text-center text-base-content/60"
                          colSpan={4}
                        >
                          <Spinner />
                        </TableCell>
                      </TableRow>
                    ) : workspaces.length === 0 ? (
                      <TableRow>
                        <TableCell
                          className="py-6 text-center text-base-content/60"
                          colSpan={4}
                        >
                          No workspaces found
                        </TableCell>
                      </TableRow>
                    ) : (
                      workspaces.map((w) => (
                        <TableRow key={w.id}>
                          <TableCell>
                            <Link
                              className="font-semibold hover:underline"
                              href={`/orbit/workspaces/${w.id}`}
                            >
                              {w.name}
                            </Link>
                            <div className="text-base-content/60 text-xs">
                              {w.slug}
                            </div>
                          </TableCell>
                          <TableCell className="text-base-content/60">
                            {w.ownerEmail ? (
                              <Link
                                className="hover:text-base-content hover:underline"
                                href={`/orbit/users/${w.createdBy}`}
                              >
                                {w.ownerEmail}
                              </Link>
                            ) : (
                              w.createdBy
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge
                              className={
                                w.status === "ACTIVE"
                                  ? "text-success"
                                  : undefined
                              }
                              variant={
                                w.status === "ACTIVE"
                                  ? "default"
                                  : "destructive"
                              }
                            >
                              {w.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-base-content/60">
                            {formatDateTime(w.createdAt)}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </OrbitTableScroll>
            </CardContent>
          </Card>
        )}

        <OrbitPagination
          onPageChange={setPage}
          page={page}
          totalPages={totalPages}
        />
      </div>
    </div>
  );
}
