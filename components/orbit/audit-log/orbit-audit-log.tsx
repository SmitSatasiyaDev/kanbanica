"use client";

import { useCallback, useState } from "react";
import useSWR from "swr";
import { orbitFetcher } from "@/components/orbit/orbit-fetcher";
import { OrbitLoadError } from "@/components/orbit/orbit-load-error";
import { OrbitPagination } from "@/components/orbit/orbit-pagination";
import { OrbitTableScroll } from "@/components/orbit/orbit-table-scroll";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/search-input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";
import { formatCount, formatInstant } from "@/lib/orbit/format";
import { cn } from "@/lib/utils";
import { AuditEntity } from "./audit-entity";

// A JSON-serialized `audit_logs` row from GET /api/admin/audit-log
// (db/schema/audit-logs.ts): `createdAt` is an ISO string here, not a Date.
interface AuditLogEntry {
  action: string;
  actorEmail: string | null;
  actorId: string | null;
  createdAt: string;
  description: string;
  entityId: string | null;
  entityType: string;
  id: string;
}

interface AuditLogResponse {
  logs: AuditLogEntry[];
  page: number;
  pageSize: number;
  total: number;
}

const COLUMN_COUNT = 5;
const SKELETON_ROWS = ["a", "b", "c", "d", "e", "f"];

export function OrbitAuditLog({ timeZone }: { timeZone: string }) {
  const { query, setQuery, debouncedQuery } = useDebouncedSearch();
  // The page belongs to the search it was chosen for, so a new search starts
  // on page 1 without an effect.
  const [pageChoice, setPageChoice] = useState({ search: "", page: 1 });
  const page = pageChoice.search === debouncedQuery ? pageChoice.page : 1;

  const params = new URLSearchParams({ page: String(page) });
  if (debouncedQuery) {
    params.set("search", debouncedQuery);
  }

  const { data, error, isLoading, isValidating } = useSWR<AuditLogResponse>(
    `/api/admin/audit-log?${params}`,
    orbitFetcher,
    { keepPreviousData: true }
  );

  const changeQuery = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) =>
      setQuery(event.target.value),
    [setQuery]
  );
  const clearQuery = useCallback(() => setQuery(""), [setQuery]);
  const changePage = useCallback(
    (next: number) => setPageChoice({ search: debouncedQuery, page: next }),
    [debouncedQuery]
  );

  const total = data?.total ?? 0;
  const totalPages = data ? Math.ceil(data.total / data.pageSize) : 0;
  const searching = debouncedQuery !== "";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full sm:max-w-sm">
          <SearchInput
            aria-label="Search audit log by action"
            onChange={changeQuery}
            placeholder="Search by action…"
            value={query}
          />
        </div>
        {data ? (
          <p className="text-base-content/60 text-sm">
            {formatCount(total)} {searching ? "matching " : ""}
            {total === 1 ? "entry" : "entries"}
          </p>
        ) : null}
      </div>

      {error ? (
        <OrbitLoadError error={error} />
      ) : (
        <>
          <Card className="py-0">
            <CardContent
              aria-busy={isValidating}
              className={cn(
                "p-0 transition-opacity",
                isValidating && !isLoading ? "opacity-60" : null
              )}
            >
              <OrbitTableScroll label="Audit log entries">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Time</TableHead>
                      <TableHead>Action</TableHead>
                      <TableHead>Actor</TableHead>
                      <TableHead>Entity</TableHead>
                      <TableHead>Description</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading ? (
                      SKELETON_ROWS.map((key) => (
                        <TableRow key={key}>
                          <TableCell colSpan={COLUMN_COUNT}>
                            <Skeleton className="h-4 w-full rounded-md" />
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <AuditRows
                        logs={data?.logs ?? []}
                        onClearSearch={searching ? clearQuery : null}
                        timeZone={timeZone}
                      />
                    )}
                  </TableBody>
                </Table>
              </OrbitTableScroll>
            </CardContent>
          </Card>
          <OrbitPagination
            onPageChange={changePage}
            page={page}
            totalPages={totalPages}
          />
        </>
      )}
    </div>
  );
}

function AuditRows({
  logs,
  onClearSearch,
  timeZone,
}: {
  logs: AuditLogEntry[];
  /** Set while a search is active, so the empty state can offer to clear it. */
  onClearSearch: (() => void) | null;
  timeZone: string;
}) {
  if (logs.length === 0) {
    return (
      <TableRow>
        <TableCell className="py-10 text-center" colSpan={COLUMN_COUNT}>
          <p className="font-medium">No entries found</p>
          {onClearSearch ? (
            <div className="mt-3">
              <Button
                onClick={onClearSearch}
                size="sm"
                type="button"
                variant="outline"
              >
                Clear search
              </Button>
            </div>
          ) : null}
        </TableCell>
      </TableRow>
    );
  }

  return logs.map((log) => (
    <TableRow key={log.id}>
      <TableCell className="text-base-content/60 text-xs">
        {formatInstant(log.createdAt, timeZone)}
      </TableCell>
      <TableCell className="font-mono text-xs">{log.action}</TableCell>
      <TableCell className="text-base-content/60 text-xs">
        {log.actorEmail ?? log.actorId ?? (
          <span title="No actor recorded">—</span>
        )}
      </TableCell>
      <TableCell className="text-xs">
        <AuditEntity entityId={log.entityId} entityType={log.entityType} />
      </TableCell>
      <TableCell className="min-w-64 whitespace-normal text-base-content/60 text-xs">
        {log.description}
      </TableCell>
    </TableRow>
  ));
}
