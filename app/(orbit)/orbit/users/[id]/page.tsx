import { ArrowLeftIcon } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OrbitDateTime } from "@/components/orbit/orbit-date-time";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { OrbitTableScroll } from "@/components/orbit/orbit-table-scroll";
import {
  UserBanForm,
  UserDeleteButton,
  UserRoleForm,
} from "@/components/orbit/user-actions";
import { UserImpersonateButton } from "@/components/orbit/user-impersonate-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ADMIN_ROLE } from "@/config/platform";
import { requireAdmin } from "@/lib/authz";
import { getOrbitUserDetail } from "@/lib/orbit/users";

export const metadata = {
  title: "User",
};

const LINK_FOCUS =
  "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100";

// Workspace roles and statuses are stored in capitals ("OWNER", "ACTIVE").
function sentenceCase(value: string): string {
  const lower = value.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export default async function OrbitUserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const admin = await requireAdmin();
  const { id } = await params;
  const detail = await getOrbitUserDetail(id);
  if (!detail) {
    notFound();
  }

  const { user: target, sessions, workspaces } = detail;
  const isSelf = target.id === admin.user.id;
  const isAdminTarget = target.role === ADMIN_ROLE;

  return (
    <div className="space-y-6">
      <div>
        <Link
          className={`mb-4 inline-flex items-center gap-1.5 text-base-content/60 text-sm hover:text-base-content ${LINK_FOCUS}`}
          href="/orbit/users"
        >
          <ArrowLeftIcon className="size-3.5" />
          Back to users
        </Link>
        <OrbitPageHeader
          description={target.email}
          eyebrow="User"
          title={target.name || target.email}
        />
      </div>

      {isSelf ? (
        <p className="text-base-content/60 text-sm">
          This is your own account. Role, ban, impersonation and delete are not
          available here.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <UserRoleForm role={target.role} userId={target.id} />
          <UserBanForm banned={target.banned} userId={target.id} />
          {/* Better Auth refuses to impersonate an admin, so the button is not
              offered for one. */}
          {!isAdminTarget && <UserImpersonateButton userId={target.id} />}
          <UserDeleteButton
            afterDeleteHref="/orbit/users"
            currentUserId={admin.user.id}
            email={target.email}
            userId={target.id}
          />
        </div>
      )}

      <Card>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 md:grid-cols-4">
            <div>
              <dt className="text-base-content/60 text-xs">Status</dt>
              <dd className="mt-1 font-medium">
                <Badge
                  className={target.banned ? undefined : "text-success"}
                  variant={target.banned ? "destructive" : "default"}
                >
                  {target.banned ? "Banned" : "Active"}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="text-base-content/60 text-xs">Role</dt>
              <dd className="mt-1 font-medium">
                {isAdminTarget ? "Admin" : "User"}
              </dd>
            </div>
            <div>
              <dt className="text-base-content/60 text-xs">Email verified</dt>
              <dd className="mt-1 font-medium">
                {target.emailVerified ? "Yes" : "No"}
              </dd>
            </div>
            <div>
              <dt className="text-base-content/60 text-xs">Joined</dt>
              <dd className="mt-1 font-medium">
                <OrbitDateTime value={target.createdAt} variant="date" />
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {target.banReason && (
        <Alert className="rounded-xl" variant="destructive">
          <AlertTitle>Ban reason</AlertTitle>
          <AlertDescription>{target.banReason}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Workspaces ({workspaces.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <OrbitTableScroll label="Workspaces">
            <Table className="min-w-[36rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>Workspace</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Joined</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {workspaces.length === 0 ? (
                  <TableRow>
                    <TableCell
                      className="py-8 text-center text-base-content/60"
                      colSpan={4}
                    >
                      No workspaces
                    </TableCell>
                  </TableRow>
                ) : (
                  workspaces.map((w) => (
                    <TableRow key={w.workspaceId}>
                      <TableCell className="min-w-40 max-w-64 whitespace-normal wrap-anywhere">
                        <Link
                          className={`font-semibold hover:underline ${LINK_FOCUS}`}
                          href={`/orbit/workspaces/${w.workspaceId}`}
                        >
                          {w.workspaceName}
                        </Link>
                      </TableCell>
                      <TableCell>{sentenceCase(w.role)}</TableCell>
                      <TableCell>{sentenceCase(w.status)}</TableCell>
                      <TableCell className="whitespace-nowrap text-base-content/60">
                        <OrbitDateTime
                          fallback="Not joined yet"
                          value={w.joinedAt}
                          variant="date"
                        />
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </OrbitTableScroll>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sessions ({sessions.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <OrbitTableScroll label="Sessions">
            <Table className="min-w-[36rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>Created</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead>IP address</TableHead>
                  <TableHead>Impersonated by</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sessions.length === 0 ? (
                  <TableRow>
                    <TableCell
                      className="py-8 text-center text-base-content/60"
                      colSpan={4}
                    >
                      No active sessions
                    </TableCell>
                  </TableRow>
                ) : (
                  sessions.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="whitespace-nowrap">
                        <OrbitDateTime value={s.createdAt} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <OrbitDateTime value={s.expiresAt} />
                      </TableCell>
                      <TableCell>
                        {s.ipAddress ?? (
                          <span className="text-base-content/60">Unknown</span>
                        )}
                      </TableCell>
                      <TableCell className="break-all">
                        {s.impersonatedBy ?? (
                          <span className="text-base-content/60">None</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </OrbitTableScroll>
        </CardContent>
      </Card>
    </div>
  );
}
