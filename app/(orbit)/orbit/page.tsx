import { desc } from "drizzle-orm";
import Link from "next/link";
import { AuditEntity } from "@/components/orbit/audit-log/audit-entity";
import { StatBlock } from "@/components/orbit/insights/stat-block";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { OrbitTableScroll } from "@/components/orbit/orbit-table-scroll";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ADMIN_ROLE } from "@/config/platform";
import { user } from "@/db/schema";
import { requireAdmin } from "@/lib/authz";
import { db } from "@/lib/db";
import { formatCount, formatInstant } from "@/lib/orbit/format";
import { getOrbitOverview } from "@/lib/orbit/overview";
import { getUserTimezone } from "@/lib/user-timezone";
import { getQueueSummary } from "@/lib/worker/queue-inspection";

export const metadata = {
  title: "Orbit",
};

export default async function OrbitPage() {
  const admin = await requireAdmin();
  const [overview, queues, recentUsers, timeZone] = await Promise.all([
    getOrbitOverview(),
    getQueueSummary(),
    db.select().from(user).orderBy(desc(user.createdAt)).limit(5),
    getUserTimezone(admin.user.id),
  ]);

  return (
    <div>
      <OrbitPageHeader
        description="Users, workspaces, support, analytics and system health."
        title="Overview"
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatBlock label="Users" value={formatCount(overview.totalUsers)} />
        <StatBlock
          label="Workspaces"
          value={formatCount(overview.totalWorkspaces)}
        />
        <StatBlock
          label="Tasks"
          note="Not counting the trash"
          value={formatCount(overview.totalTasks)}
        />
        <StatBlock
          href="/orbit/tickets"
          label="Open tickets"
          value={formatCount(overview.openTickets)}
        />
        <StatBlock
          label="Signups today"
          note="Since 00:00 UTC"
          value={formatCount(overview.newSignupsToday)}
        />
        <StatBlock
          label="Signups this month"
          note="Since the 1st, UTC"
          value={formatCount(overview.newSignupsThisMonth)}
        />
        <StatBlock
          label="Outbox emails"
          value={formatCount(overview.outboxEmails)}
        />
        <StatBlock label="Queue states" value={formatCount(queues.length)} />
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Recent users</CardTitle>
          <CardDescription>
            The five most recently registered accounts.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-base-300">
            {recentUsers.map((item) => (
              <Link
                className="flex items-center gap-3 px-(--card-spacing) py-3 transition-colors hover:bg-base-200/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-base-content"
                href={`/orbit/users/${item.id}`}
                key={item.id}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-base-200 font-black text-base-content/60 text-xs">
                  {(item.name ?? item.email).slice(0, 2).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-sm">{item.email}</p>
                  {item.name ? (
                    <p className="truncate text-base-content/60 text-xs">
                      {item.name}
                    </p>
                  ) : null}
                </div>
                <Badge
                  className={
                    item.role === ADMIN_ROLE ? "text-success" : undefined
                  }
                  variant={item.role === ADMIN_ROLE ? "default" : "secondary"}
                >
                  {item.role === ADMIN_ROLE ? "Admin" : "User"}
                </Badge>
                <span className="hidden font-mono text-base-content/60 text-xs sm:block">
                  {item.id.slice(0, 8)}
                </span>
              </Link>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Recent activity</CardTitle>
          <CardDescription>
            The 20 newest admin and security events.
          </CardDescription>
          <CardAction>
            <Button asChild size="sm" variant="outline">
              <Link href="/orbit/audit-log">View audit log</Link>
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="p-0">
          <OrbitTableScroll label="Recent activity">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Entity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview.recentActivity.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="text-base-content/60 text-xs">
                      {formatInstant(entry.createdAt, timeZone)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {entry.action}
                    </TableCell>
                    <TableCell className="text-base-content/60 text-xs">
                      {entry.actorEmail ?? entry.actorId ?? (
                        <span title="No actor recorded">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      <AuditEntity
                        entityId={entry.entityId}
                        entityType={entry.entityType}
                      />
                    </TableCell>
                  </TableRow>
                ))}
                {overview.recentActivity.length === 0 ? (
                  <TableRow>
                    <TableCell
                      className="py-8 text-center text-base-content/60"
                      colSpan={4}
                    >
                      No activity yet
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </OrbitTableScroll>
        </CardContent>
      </Card>
    </div>
  );
}
