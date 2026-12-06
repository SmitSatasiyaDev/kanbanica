import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { liveAdminRow } from "@/lib/admin-auth";
import { auth } from "@/lib/auth";

export async function getCurrentSession() {
  return auth.api.getSession({ headers: await headers() });
}

export async function requireSession() {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}

export async function requireAdmin() {
  const session = await requireSession();
  const freshUser = await liveAdminRow(session.user.id);

  if (!freshUser) {
    redirect("/post-auth");
  }

  return {
    ...session,
    user: {
      ...session.user,
      banned: freshUser.banned,
      email: freshUser.email,
      role: freshUser.role,
    },
  };
}
