import Link from "next/link";
import { redirect } from "next/navigation";
import { OrbitDateTime } from "@/components/orbit/orbit-date-time";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { OrbitPagination } from "@/components/orbit/orbit-pagination";
import { OrbitTableScroll } from "@/components/orbit/orbit-table-scroll";
import {
  UserBanForm,
  UserDeleteButton,
  UserRoleForm,
} from "@/components/orbit/user-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
import {
  ORBIT_USERS_PAGE_SIZE,
  type OrbitUserStatus,
  orbitUsersHref,
  parseOrbitUserListParams,
} from "@/lib/orbit/user-list-params";
import { listOrbitUsers } from "@/lib/orbit/users";

export const metadata = {
  title: "Users",
};

const STATUS_TABS: readonly { label: string; value: OrbitUserStatus }[] = [
  { label: "All", value: "all" },
  { label: "Active", value: "active" },
  { label: "Banned", value: "banned" },
];

const LINK_FOCUS =
  "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-base-content focus-visible:ring-offset-1 focus-visible:ring-offset-base-100";

export default async function OrbitUsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireAdmin();
  const params = parseOrbitUserListParams(await searchParams);
  const { users, total } = await listOrbitUsers(params);

  const totalPages = Math.max(1, Math.ceil(total / ORBIT_USERS_PAGE_SIZE));
  if (params.page > totalPages) {
    redirect(orbitUsersHref({ ...params, page: totalPages }));
  }

  const filtered = params.q !== "" || params.status !== "all";

  return (
    <div className="space-y-6">
      <OrbitPageHeader
        description={`Search accounts, change roles, ban and delete. Open a user for sessions, workspaces and impersonation. ${total} ${total === 1 ? "user" : "users"}.`}
        eyebrow="Admin"
        title="Users"
      />

      <Card>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <form
            action="/orbit/users"
            className="flex min-w-0 flex-1 gap-2 sm:max-w-md"
            method="get"
            role="search"
          >
            <Input
              aria-label="Search users by name or email"
              defaultValue={params.q}
              maxLength={100}
              name="q"
              placeholder="Name or email"
              type="search"
            />
            <input name="status" type="hidden" value={params.status} />
            <Button size="sm" type="submit">
              Search
            </Button>
          </form>

          <nav
            aria-label="Filter by status"
            className="inline-flex w-fit gap-1 rounded-md border border-base-300 p-0.5"
          >
            {STATUS_TABS.map((tab) => {
              const active = params.status === tab.value;
              return (
                <Button
                  asChild
                  key={tab.value}
                  size="sm"
                  variant={active ? "default" : "ghost"}
                >
                  <Link
                    aria-current={active ? "page" : undefined}
                    href={orbitUsersHref({
                      page: 1,
                      q: params.q,
                      status: tab.value,
                    })}
                  >
                    {tab.label}
                  </Link>
                </Button>
              );
            })}
          </nav>
        </CardContent>

        <CardContent className="p-0">
          <OrbitTableScroll label="Users">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.length === 0 ? (
                  <TableRow>
                    <TableCell className="py-10 text-center" colSpan={5}>
                      <p className="font-semibold">No users found</p>
                      <p className="mt-1 text-base-content/60 text-sm">
                        {filtered
                          ? "No accounts match this search and status."
                          : "No accounts exist on this instance yet."}
                      </p>
                      {filtered && (
                        <Button
                          asChild
                          className="mt-4"
                          size="sm"
                          variant="outline"
                        >
                          <Link href="/orbit/users">Clear filters</Link>
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ) : (
                  users.map((item) => {
                    const isSelf = item.id === admin.user.id;
                    return (
                      <TableRow key={item.id}>
                        <TableCell className="min-w-48 max-w-72 whitespace-normal">
                          <Link
                            className={`break-all font-semibold hover:underline ${LINK_FOCUS}`}
                            href={`/orbit/users/${item.id}`}
                          >
                            {item.email}
                          </Link>
                          <div className="break-words text-base-content/60 text-xs">
                            {item.name}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={
                              item.role === ADMIN_ROLE
                                ? "text-success"
                                : undefined
                            }
                            variant={
                              item.role === ADMIN_ROLE ? "default" : "secondary"
                            }
                          >
                            {item.role === ADMIN_ROLE ? "Admin" : "User"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={item.banned ? undefined : "text-success"}
                            variant={item.banned ? "destructive" : "default"}
                          >
                            {item.banned ? "Banned" : "Active"}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <OrbitDateTime value={item.createdAt} />
                        </TableCell>
                        <TableCell>
                          {isSelf ? (
                            <span className="text-base-content/60 text-xs">
                              This is you
                            </span>
                          ) : (
                            <div className="flex flex-nowrap gap-2">
                              <UserRoleForm role={item.role} userId={item.id} />
                              <UserBanForm
                                banned={item.banned}
                                userId={item.id}
                              />
                              <UserDeleteButton
                                currentUserId={admin.user.id}
                                email={item.email}
                                userId={item.id}
                              />
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </OrbitTableScroll>
        </CardContent>
      </Card>

      <OrbitPagination
        hrefFor={(page) => orbitUsersHref({ ...params, page })}
        page={params.page}
        totalPages={totalPages}
      />
    </div>
  );
}
