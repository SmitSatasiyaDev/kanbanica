import { and, count, desc, eq, gt, ilike, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { session, user, workspace, workspaceMember } from "@/db/schema";
import { db } from "@/lib/db";
import { likeContains } from "@/lib/like";
import {
  ORBIT_USERS_PAGE_SIZE,
  type OrbitUserListParams,
} from "@/lib/orbit/user-list-params";

export type OrbitUserRow = {
  id: string;
  name: string;
  email: string;
  role: string | null;
  banned: boolean;
  createdAt: Date;
};

export type OrbitSessionRow = {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  ipAddress: string | null;
  // The admin's email when that account still exists, otherwise the raw id.
  impersonatedBy: string | null;
};

export type OrbitUserWorkspaceRow = {
  workspaceId: string;
  workspaceName: string;
  role: string;
  status: string;
  joinedAt: Date | null;
};

export async function listOrbitUsers(
  p: OrbitUserListParams
): Promise<{ users: OrbitUserRow[]; total: number }> {
  const conditions = [];
  if (p.q) {
    const pattern = likeContains(p.q);
    conditions.push(or(ilike(user.name, pattern), ilike(user.email, pattern)));
  }
  if (p.status === "active") {
    conditions.push(eq(user.banned, false));
  }
  if (p.status === "banned") {
    conditions.push(eq(user.banned, true));
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [users, totalRows] = await Promise.all([
    db
      .select({
        banned: user.banned,
        createdAt: user.createdAt,
        email: user.email,
        id: user.id,
        name: user.name,
        role: user.role,
      })
      .from(user)
      .where(where)
      // `id` breaks ties so paging never repeats or skips a row that shares a
      // sign-up timestamp.
      .orderBy(desc(user.createdAt), desc(user.id))
      .limit(ORBIT_USERS_PAGE_SIZE)
      .offset((p.page - 1) * ORBIT_USERS_PAGE_SIZE),
    db.select({ count: count() }).from(user).where(where),
  ]);

  return { total: totalRows[0]?.count ?? 0, users };
}

export async function getOrbitUserDetail(id: string): Promise<{
  user: typeof user.$inferSelect;
  sessions: OrbitSessionRow[];
  workspaces: OrbitUserWorkspaceRow[];
} | null> {
  const [target] = await db.select().from(user).where(eq(user.id, id)).limit(1);
  if (!target) {
    return null;
  }

  const impersonator = alias(user, "impersonator");

  const [sessionRows, workspaces] = await Promise.all([
    // Explicit columns: `session.token` is a live credential and must never
    // reach a page, a log or an error.
    db
      .select({
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
        id: session.id,
        impersonatedBy: session.impersonatedBy,
        impersonatorEmail: impersonator.email,
        ipAddress: session.ipAddress,
      })
      .from(session)
      .leftJoin(impersonator, eq(impersonator.id, session.impersonatedBy))
      .where(and(eq(session.userId, id), gt(session.expiresAt, new Date())))
      .orderBy(desc(session.createdAt)),
    db
      .select({
        joinedAt: workspaceMember.joinedAt,
        role: workspaceMember.role,
        status: workspaceMember.status,
        workspaceId: workspaceMember.workspaceId,
        workspaceName: workspace.name,
      })
      .from(workspaceMember)
      .innerJoin(workspace, eq(workspaceMember.workspaceId, workspace.id))
      .where(eq(workspaceMember.userId, id))
      .orderBy(workspace.name),
  ]);

  return {
    sessions: sessionRows.map((row) => ({
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      id: row.id,
      impersonatedBy: row.impersonatorEmail ?? row.impersonatedBy,
      ipAddress: row.ipAddress,
    })),
    user: target,
    workspaces,
  };
}
