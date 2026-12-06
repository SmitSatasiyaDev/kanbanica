import { and, count, desc, eq, ilike } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { user, workspace } from "@/db/schema";
import { getAdminSession } from "@/lib/admin-auth";
import { parseAdminListParams } from "@/lib/admin-list-params";
import { db } from "@/lib/db";
import { likeContains } from "@/lib/like";

export async function GET(req: NextRequest) {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { offset, page, pageSize, search } = parseAdminListParams(
    req.nextUrl.searchParams
  );

  // `%` and `_` in the search text are literal characters, not wildcards.
  const conditions = search
    ? [ilike(workspace.name, likeContains(search))]
    : [];
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [workspaces, [totalRow]] = await Promise.all([
    db
      .select({
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        status: workspace.status,
        createdAt: workspace.createdAt,
        createdBy: workspace.createdBy,
        ownerEmail: user.email,
        ownerName: user.name,
      })
      .from(workspace)
      .leftJoin(user, eq(workspace.createdBy, user.id))
      .where(where)
      .orderBy(desc(workspace.createdAt))
      .limit(pageSize)
      .offset(offset),
    db.select({ count: count() }).from(workspace).where(where),
  ]);

  return NextResponse.json({
    workspaces,
    total: totalRow.count,
    page,
    pageSize,
  });
}
