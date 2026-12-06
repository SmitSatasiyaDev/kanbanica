"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { orbitFetcher } from "@/components/orbit/orbit-fetcher";
import { OrbitLoadError } from "@/components/orbit/orbit-load-error";
import { OrbitPagination } from "@/components/orbit/orbit-pagination";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/search-input";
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
  const [page, setPage] = useState(1);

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

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="sm:w-72">
          <SearchInput
            aria-label="Search tickets by subject"
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            onClear={() => {
              setQuery("");
              setPage(1);
            }}
            placeholder="Search by subject…"
            value={query}
          />
        </div>
        <div className="max-w-full overflow-x-auto">
          <Tabs
            onValueChange={(value) => {
              setStatus(
                value === "ALL" || !isTicketStatus(value) ? "ALL" : value
              );
              setPage(1);
            }}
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
                    <TableRow>
                      <TableCell
                        className="py-6 text-center text-base-content/60"
                        colSpan={6}
                      >
                        Loading…
                      </TableCell>
                    </TableRow>
                  ) : tickets.length === 0 ? (
                    <TableRow>
                      <TableCell
                        className="py-6 text-center text-base-content/60"
                        colSpan={6}
                      >
                        No tickets found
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
                            className="font-medium underline-offset-4 hover:underline focus-visible:underline"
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
                              className="underline-offset-4 hover:text-base-content hover:underline focus-visible:underline"
                              href={`/orbit/users/${t.userId}`}
                            >
                              {t.userEmail}
                            </Link>
                          ) : (
                            t.userId
                          )}
                        </TableCell>
                        <TableCell className="text-base-content/60">
                          {new Date(t.createdAt).toLocaleDateString()}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <OrbitPagination
            onPageChange={setPage}
            page={page}
            totalPages={totalPages}
          />
        </>
      )}
    </div>
  );
}
