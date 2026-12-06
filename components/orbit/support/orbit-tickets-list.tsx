"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { OrbitDateTime } from "@/components/orbit/orbit-date-time";
import { orbitFetcher } from "@/components/orbit/orbit-fetcher";
import { ORBIT_LINK_FOCUS } from "@/components/orbit/orbit-link-focus";
import { OrbitLoadError } from "@/components/orbit/orbit-load-error";
import { OrbitPagination } from "@/components/orbit/orbit-pagination";
import { OrbitTableScroll } from "@/components/orbit/orbit-table-scroll";
import { Badge } from "@/components/ui/badge";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";
import {
  TICKET_STATUSES,
  type TicketStatus,
  ticketStatusLabel,
} from "./ticket-status";

const PAGE_SIZE = 50;
const COLUMN_COUNT = 6;
const SKELETON_ROWS = ["a", "b", "c", "d", "e", "f"];

type StatusFilter = "ALL" | TicketStatus;

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: "ALL", label: "All" },
  ...TICKET_STATUSES.map((s) => ({ key: s, label: ticketStatusLabel(s) })),
];

// The Badge primitive has no fill, so the status reads through text color:
// open is the one that needs action, closed fades back.
const STATUS_BADGE_CLASS: Record<TicketStatus, string> = {
  OPEN: "text-success",
  IN_PROGRESS: "text-base-content",
  CLOSED: "text-base-content/60",
};

interface AdminTicket {
  assignedTo: string | null;
  category: string;
  createdAt: string;
  id: string;
  status: string;
  subject: string;
  ticketNumber: string;
  userEmail: string | null;
  userId: string;
  userName: string | null;
}

interface TicketsResponse {
  page: number;
  pageSize: number;
  tickets: AdminTicket[];
  total: number;
}

function isTicketStatus(value: string): value is TicketStatus {
  return (TICKET_STATUSES as readonly string[]).includes(value);
}

export function OrbitTicketsList() {
  const { query, setQuery, debouncedQuery } = useDebouncedSearch();
  const [status, setStatus] = useState<StatusFilter>("ALL");
  // The page belongs to the search and tab it was chosen for, so a new search
  // or tab starts on page 1 without a wasted fetch of the old search.
  const [pageChoice, setPageChoice] = useState({
    page: 1,
    search: "",
    status: "ALL" as StatusFilter,
  });
  const page =
    pageChoice.search === debouncedQuery && pageChoice.status === status
      ? pageChoice.page
      : 1;
  const filtered = debouncedQuery !== "" || status !== "ALL";

  const params = new URLSearchParams({ page: String(page) });
  if (debouncedQuery) {
    params.set("search", debouncedQuery);
  }
  if (status !== "ALL") {
    params.set("status", status);
  }

  const { data, error, isLoading } = useSWR<TicketsResponse>(
    `/api/admin/tickets?${params}`,
    orbitFetcher,
    { keepPreviousData: true }
  );

  const tickets = data?.tickets ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  function changePage(next: number) {
    setPageChoice({ page: next, search: debouncedQuery, status });
  }

  function clearFilters() {
    setQuery("");
    setStatus("ALL");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="sm:w-72">
          <SearchInput
            aria-label="Search tickets by subject"
            onChange={(e) => setQuery(e.target.value)}
            onClear={() => setQuery("")}
            placeholder="Search by subject…"
            value={query}
          />
        </div>
        <div className="max-w-full overflow-x-auto">
          <Tabs
            onValueChange={(value) =>
              setStatus(
                value === "ALL" || !isTicketStatus(value) ? "ALL" : value
              )
            }
            value={status}
          >
            <TabsList>
              {STATUS_TABS.map((tab) => (
                <TabsTrigger key={tab.key} value={tab.key}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </div>

      {error ? (
        <OrbitLoadError error={error} />
      ) : (
        <>
          <p className="text-base-content/60 text-sm">
            {total.toLocaleString()} {total === 1 ? "ticket" : "tickets"}
          </p>

          <Card className="py-0">
            <CardContent className="p-0">
              <OrbitTableScroll label="Support tickets">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Number</TableHead>
                      <TableHead>Subject</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Submitted by</TableHead>
                      <TableHead>Created</TableHead>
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
                    ) : tickets.length === 0 ? (
                      <TableRow>
                        <TableCell
                          className="py-10 text-center"
                          colSpan={COLUMN_COUNT}
                        >
                          <p className="font-semibold">No tickets found</p>
                          <p className="mt-1 text-base-content/60 text-sm">
                            {filtered
                              ? "No tickets match this search and status."
                              : "Tickets that people send from the app appear here."}
                          </p>
                          {filtered ? (
                            <Button
                              className="mt-4"
                              onClick={clearFilters}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              Clear filters
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ) : (
                      tickets.map((t) => (
                        <TableRow key={t.id}>
                          <TableCell className="font-mono text-base-content/60 text-xs">
                            {t.ticketNumber}
                          </TableCell>
                          <TableCell className="min-w-56 whitespace-normal">
                            <Link
                              className={`font-medium underline-offset-4 hover:underline ${ORBIT_LINK_FOCUS}`}
                              href={`/orbit/tickets/${t.id}`}
                            >
                              {t.subject}
                            </Link>
                          </TableCell>
                          <TableCell className="text-base-content/60">
                            {t.category}
                          </TableCell>
                          <TableCell>
                            <Badge
                              className={
                                isTicketStatus(t.status)
                                  ? STATUS_BADGE_CLASS[t.status]
                                  : "text-base-content/60"
                              }
                            >
                              {ticketStatusLabel(t.status)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-base-content/60">
                            {t.userEmail ? (
                              <Link
                                className={`underline-offset-4 hover:text-base-content hover:underline ${ORBIT_LINK_FOCUS}`}
                                href={`/orbit/users/${t.userId}`}
                              >
                                {t.userEmail}
                              </Link>
                            ) : (
                              t.userId
                            )}
                          </TableCell>
                          <TableCell className="text-base-content/60">
                            <OrbitDateTime value={t.createdAt} variant="date" />
                          </TableCell>
                        </TableRow>
                      ))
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
