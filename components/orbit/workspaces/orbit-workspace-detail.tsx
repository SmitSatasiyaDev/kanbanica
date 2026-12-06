"use client";

import { TrashIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { StatBlock } from "@/components/orbit/insights/stat-block";
import { OrbitBackLink } from "@/components/orbit/orbit-back-link";
import { orbitFetcher } from "@/components/orbit/orbit-fetcher";
import { ORBIT_LINK_FOCUS } from "@/components/orbit/orbit-link-focus";
import { OrbitLoadError } from "@/components/orbit/orbit-load-error";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { OrbitTableScroll } from "@/components/orbit/orbit-table-scroll";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount } from "@/lib/orbit/format";
import { canForceDelete } from "./force-delete";
import { workspaceApiUrl } from "./workspace-url";

interface WorkspaceMemberRow {
  email: string;
  id: string;
  role: string;
  status: string;
  userEmail: string | null;
  userId: string | null;
  userName: string | null;
}

interface WorkspaceDetailResponse {
  members: WorkspaceMemberRow[];
  stats: { comments: number; spaces: number; tasks: number };
  workspace: { id: string; name: string; slug: string };
}

const DELETE_ERROR = "Couldn't delete this workspace.";

export function OrbitWorkspaceDetail({ id }: { id: string }) {
  const router = useRouter();
  const { data, error, isLoading } = useSWR<WorkspaceDetailResponse>(
    workspaceApiUrl(id),
    orbitFetcher
  );
  const [open, setOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [deleting, setDeleting] = useState(false);

  if (error) {
    // A header keeps the page's h1 and its place when the workspace is gone.
    return (
      <div>
        <OrbitPageHeader eyebrow="People" title="Workspace" />
        <OrbitLoadError
          backHref="/orbit/workspaces"
          backLabel="Back to workspaces"
          error={error}
        />
      </div>
    );
  }
  if (isLoading || !data) {
    return (
      <div aria-busy="true" className="space-y-4">
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    );
  }

  const { workspace: ws, members, stats } = data;

  function closeDialog(next: boolean) {
    if (deleting) {
      return;
    }
    setOpen(next);
    if (!next) {
      setConfirmName("");
    }
  }

  async function confirmDelete() {
    if (!canForceDelete(confirmName, ws.name)) {
      return;
    }
    setDeleting(true);
    try {
      const res = await fetch(workspaceApiUrl(id), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "Force deleted by admin",
          confirmName,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        toast.error(body?.error ?? DELETE_ERROR);
        setDeleting(false);
        return;
      }
    } catch {
      toast.error(DELETE_ERROR);
      setDeleting(false);
      return;
    }
    router.push("/orbit/workspaces");
  }

  const statCards = [
    { label: "Projects", value: stats.spaces },
    { label: "Tasks", value: stats.tasks },
    { label: "Comments", value: stats.comments },
  ];

  return (
    <div>
      <OrbitPageHeader
        description={`/${ws.slug}`}
        eyebrow="People"
        title={ws.name}
      />

      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <OrbitBackLink href="/orbit/workspaces">
            Back to workspaces
          </OrbitBackLink>
          <Button
            onClick={() => setOpen(true)}
            size="sm"
            type="button"
            variant="destructive"
          >
            Force delete
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {statCards.map(({ label, value }) => (
            <StatBlock key={label} label={label} value={formatCount(value)} />
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Members ({members.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <OrbitTableScroll label="Workspace members">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members.length === 0 ? (
                    <TableRow>
                      <TableCell
                        className="py-6 text-center text-base-content/60"
                        colSpan={4}
                      >
                        No members
                      </TableCell>
                    </TableRow>
                  ) : (
                    members.map((m) => (
                      <TableRow key={m.id}>
                        <TableCell>
                          {m.userId ? (
                            <Link
                              className={`font-semibold hover:underline ${ORBIT_LINK_FOCUS}`}
                              href={`/orbit/users/${m.userId}`}
                            >
                              {m.userName ?? m.userEmail ?? m.email}
                            </Link>
                          ) : (
                            (m.userName ?? "—")
                          )}
                        </TableCell>
                        <TableCell className="text-base-content/60">
                          {m.userEmail ?? m.email ?? "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">{m.role}</Badge>
                        </TableCell>
                        <TableCell>{m.status}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </OrbitTableScroll>
          </CardContent>
        </Card>
      </div>

      <Dialog onOpenChange={closeDialog} open={open}>
        <DialogContent className="min-w-0 text-center sm:max-w-sm">
          <div className="flex min-w-0 flex-col items-center gap-3 pt-2">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-error/10">
              <TrashIcon className="size-6 text-error" weight="fill" />
            </div>
            <div className="w-full min-w-0">
              <DialogTitle className="font-bold text-base">
                Delete this workspace?
              </DialogTitle>
              <DialogDescription className="mt-1 w-full whitespace-normal break-words">
                This permanently deletes <strong>{ws.name}</strong> and all its
                data. Type the workspace name to confirm.
              </DialogDescription>
            </div>
          </div>
          <Input
            aria-label="Workspace name"
            autoComplete="off"
            onChange={(e) => setConfirmName(e.target.value)}
            placeholder={ws.name}
            value={confirmName}
          />
          <div className="mt-2 flex min-w-0 gap-2">
            <Button
              className="flex-1"
              disabled={deleting}
              onClick={() => closeDialog(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              className="flex-1"
              disabled={!canForceDelete(confirmName, ws.name) || deleting}
              onClick={confirmDelete}
              type="button"
              variant="destructive"
            >
              {deleting ? "Deleting…" : "Delete workspace"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
