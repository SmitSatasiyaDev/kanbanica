import { asc, desc } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { helpArticle } from "@/db/schema";
import { getAdminSession } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { validateHelpArticleInput } from "@/lib/support/help-article-input";
import { createHelpArticle } from "@/lib/support/help-articles";
import { readJsonObject } from "@/lib/support/read-json-object";

export async function GET(_req: NextRequest) {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const articles = await db
    .select()
    .from(helpArticle)
    .orderBy(
      asc(helpArticle.category),
      asc(helpArticle.orderIndex),
      desc(helpArticle.createdAt)
    );

  return NextResponse.json({ articles });
}

export async function POST(req: NextRequest) {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const read = await readJsonObject(req);
  if (!read.ok) {
    return read.response;
  }

  const input = validateHelpArticleInput(read.value, "create");
  if (!input.ok) {
    return NextResponse.json({ error: input.error }, { status: 400 });
  }
  const { title, slug, category, body, isPublished } = input.value;

  const result = await createHelpArticle({
    title: title as string,
    slug,
    category: category as string,
    body,
    isPublished: isPublished === true,
    authorId: session.user.id,
    authorEmail: session.user.email,
  });

  if ("error" in result) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json({ article: result.article }, { status: 201 });
}
