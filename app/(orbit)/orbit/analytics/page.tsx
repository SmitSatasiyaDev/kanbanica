// SWAP(task-2): import OrbitPageHeader from "@/components/orbit/orbit-page-header".
import { OrbitPageHeader } from "@/components/admin/orbit-page-header";
import { StatBlock } from "@/components/orbit/insights/stat-block";
import {
  Card,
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
import { requireAdmin } from "@/lib/authz";
import { getFeatureUsage } from "@/lib/orbit/analytics";
import { formatCount, formatDay } from "@/lib/orbit/format";

export const metadata = {
  title: "Analytics",
};

export default async function OrbitAnalyticsPage() {
  await requireAdmin();
  const usage = await getFeatureUsage();
  // The query returns oldest first; the newest day is the one people look for.
  const tasksPerDay = [...usage.tasksPerDay].reverse();

  return (
    <div>
      <OrbitPageHeader
        description="Platform usage over the last 30 days."
        eyebrow="Admin"
        title="Analytics"
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatBlock
          label="Tasks"
          note="Not counting the trash"
          value={formatCount(usage.totals.tasks)}
        />
        <StatBlock
          label="Comments"
          note="All time"
          value={formatCount(usage.totals.comments)}
        />
        <StatBlock
          label="Projects"
          note="All time"
          value={formatCount(usage.totals.spaces)}
        />
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Tasks created, last 30 days</CardTitle>
          <CardDescription>
            Days with no new tasks are left out. Newest day first.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead className="text-right">Tasks created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tasksPerDay.length === 0 ? (
                <TableRow>
                  <TableCell
                    className="py-8 text-center text-base-content/60"
                    colSpan={2}
                  >
                    No tasks were created in the last 30 days.
                  </TableCell>
                </TableRow>
              ) : (
                tasksPerDay.map((row) => (
                  <TableRow key={String(row.date)}>
                    <TableCell className="text-base-content/60">
                      {formatDay(row.date)}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {formatCount(row.count)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
