import { and, count, desc, ilike } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { auditLogs } from "@/db/schema";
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
    ? [ilike(auditLogs.action, likeContains(search))]
    : [];
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [logs, [totalRow]] = await Promise.all([
    db
      .select()
      .from(auditLogs)
      .where(where)
      .orderBy(desc(auditLogs.createdAt))
      .limit(pageSize)
      .offset(offset),
    db.select({ count: count() }).from(auditLogs).where(where),
  ]);

  return NextResponse.json({ logs, total: totalRow.count, page, pageSize });
}
