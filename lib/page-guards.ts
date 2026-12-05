import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { isMcpEnabled } from "@/lib/integration-settings";
import {
  getSpacePermission,
  getWorkspaceMembership,
  spaceInWorkspace,
} from "@/lib/permissions";

// Page-level auth guards. A page segment can render without its layout
// re-running, so pages whose layout is the only auth check call these
// themselves. The redirects match the layouts' own checks.
//
// A guard that reads the session returns it (`session`), so a page that needs
// it for a service call does not read it again.

type PageSession = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

export async function requireWorkspaceAdminPage(workspaceId: string): Promise<{
  userId: string;
  role: "OWNER" | "ADMIN";
  session: PageSession;
}> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }

  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN")) {
    redirect(`/${workspaceId}`);
  }

  return { userId: session.user.id, role: membership.role, session };
}

// The Agents page: not signed in goes to /login; MCP switched off is not
// found; guests and non-members go back to the workspace home.
export async function requireAgentsPage(
  workspaceId: string
): Promise<{ userId: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }

  if (!(await isMcpEnabled())) {
    notFound();
  }

  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (!membership || membership.role === "GUEST") {
    redirect(`/${workspaceId}`);
  }

  return { userId: session.user.id };
}

// Mirrors `[workspaceId]/[spaceId]/settings/layout.tsx`: not signed in goes to
// /login; no workspace membership, or a space that is not in this workspace,
// is not found; anything below Full Access goes back to the workspace home.
export async function requireSpaceSettingsPage(
  workspaceId: string,
  spaceId: string
): Promise<{ userId: string; session: PageSession }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }

  const membership = await getWorkspaceMembership(session.user.id, workspaceId);
  if (!membership || !(await spaceInWorkspace(spaceId, workspaceId))) {
    notFound();
  }

  const permission = await getSpacePermission(
    session.user.id,
    workspaceId,
    spaceId
  );
  if (permission !== "full_access") {
    redirect(`/${workspaceId}`);
  }

  return { userId: session.user.id, session };
}

export async function canManageListSettings(
  userId: string,
  workspaceId: string,
  spaceId: string
): Promise<boolean> {
  return (
    (await getSpacePermission(userId, workspaceId, spaceId)) === "full_access"
  );
}

export async function requireListSettingsPage(
  workspaceId: string,
  spaceId: string,
  listId: string
): Promise<{ userId: string }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }

  if (!(await canManageListSettings(session.user.id, workspaceId, spaceId))) {
    redirect(`/${workspaceId}/${spaceId}/list/${listId}`);
  }

  return { userId: session.user.id };
}
