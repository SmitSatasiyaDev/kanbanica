import { type NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/admin-auth";
import { validateHelpArticleInput } from "@/lib/support/help-article-input";
import {
  deleteHelpArticle,
  updateHelpArticle,
} from "@/lib/support/help-articles";
import { readJsonObject } from "@/lib/support/read-json-object";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  const read = await readJsonObject(req);
  if (!read.ok) {
    return read.response;
  }

  const input = validateHelpArticleInput(read.value, "update");
  if (!input.ok) {
    return NextResponse.json({ error: input.error }, { status: 400 });
  }

  const result = await updateHelpArticle({
    id,
    updates: input.value,
    authorId: session.user.id,
    authorEmail: session.user.email,
  });

  if ("error" in result) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json({ article: result.article });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  const result = await deleteHelpArticle({
    id,
    authorId: session.user.id,
    authorEmail: session.user.email,
  });

  if ("error" in result) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json({ ok: true });
}
