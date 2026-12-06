import { createId } from "@paralleldrive/cuid2";
import { and, eq } from "drizzle-orm";
import { helpArticle } from "@/db/schema";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Postgres unique_violation. The driver may wrap the original error in `cause`.
function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth++) {
    if ((current as { code?: unknown }).code === "23505") {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function createHelpArticle({
  title,
  slug,
  category,
  body,
  isPublished = false,
  authorId,
  authorEmail,
}: {
  title: string;
  slug?: string;
  category: string;
  body: unknown;
  isPublished?: boolean;
  authorId: string;
  authorEmail: string;
}) {
  const id = createId();
  // A title with no ASCII letters or digits slugifies to "", which would be
  // stored as an empty slug and make the next such article clash.
  const finalSlug = slug?.trim() || slugify(title) || `article-${id}`;

  // Check for slug collision
  const existing = await db
    .select({ id: helpArticle.id })
    .from(helpArticle)
    .where(eq(helpArticle.slug, finalSlug))
    .limit(1)
    .then((r) => r[0] ?? null);

  if (existing) {
    return { error: "Slug already in use", status: 409 } as const;
  }

  const now = new Date();

  let article: typeof helpArticle.$inferSelect;
  try {
    [article] = await db
      .insert(helpArticle)
      .values({
        id,
        title,
        slug: finalSlug,
        category,
        body: body as Record<string, unknown>,
        isPublished,
        publishedAt: isPublished ? now : null,
        authorId,
        orderIndex: 0,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
  } catch (error) {
    // Two creates can both pass the check above; the unique index decides.
    if (isUniqueViolation(error)) {
      return { error: "Slug already in use", status: 409 } as const;
    }
    throw error;
  }

  void audit({
    action: "article.created",
    actorId: authorId,
    actorEmail: authorEmail,
    entityType: "help_article",
    entityId: id,
    description: `Admin created help article "${title}"`,
  });

  return { article };
}

export async function updateHelpArticle({
  id,
  updates,
  authorId,
  authorEmail,
}: {
  id: string;
  updates: {
    title?: string;
    slug?: string;
    category?: string;
    body?: unknown;
    isPublished?: boolean;
  };
  authorId: string;
  authorEmail: string;
}) {
  const existing = await db
    .select({
      id: helpArticle.id,
      slug: helpArticle.slug,
      isPublished: helpArticle.isPublished,
    })
    .from(helpArticle)
    .where(eq(helpArticle.id, id))
    .limit(1)
    .then((r) => r[0] ?? null);

  if (!existing) {
    return { error: "Not found", status: 404 } as const;
  }

  if (updates.slug && updates.slug !== existing.slug) {
    const _slugConflict = await db
      .select({ id: helpArticle.id })
      .from(helpArticle)
      .where(and(eq(helpArticle.slug, updates.slug), eq(helpArticle.id, id)))
      .limit(1)
      .then((r) => r[0] ?? null);
    // Check if slug is used by another article
    const otherSlug = await db
      .select({ id: helpArticle.id })
      .from(helpArticle)
      .where(eq(helpArticle.slug, updates.slug))
      .limit(1)
      .then((r) => r[0] ?? null);
    if (otherSlug && otherSlug.id !== id) {
      return { error: "Slug already in use", status: 409 } as const;
    }
  }

  const now = new Date();
  const isPublishing = updates.isPublished === true && !existing.isPublished;

  let article: typeof helpArticle.$inferSelect;
  try {
    [article] = await db
      .update(helpArticle)
      .set({
        ...(updates.title !== undefined && { title: updates.title }),
        ...(updates.slug !== undefined && { slug: updates.slug }),
        ...(updates.category !== undefined && { category: updates.category }),
        ...(updates.body !== undefined && {
          body: updates.body as Record<string, unknown>,
        }),
        ...(updates.isPublished !== undefined && {
          isPublished: updates.isPublished,
          publishedAt: isPublishing ? now : undefined,
        }),
        updatedAt: now,
      })
      .where(eq(helpArticle.id, id))
      .returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { error: "Slug already in use", status: 409 } as const;
    }
    throw error;
  }

  if (isPublishing) {
    void audit({
      action: "article.published",
      actorId: authorId,
      actorEmail: authorEmail,
      entityType: "help_article",
      entityId: id,
      description: `Admin published help article "${article.title}"`,
    });
  }

  return { article };
}

export async function deleteHelpArticle({
  id,
  authorId,
  authorEmail,
}: {
  id: string;
  authorId: string;
  authorEmail: string;
}) {
  const existing = await db
    .select({ id: helpArticle.id, title: helpArticle.title })
    .from(helpArticle)
    .where(eq(helpArticle.id, id))
    .limit(1)
    .then((r) => r[0] ?? null);

  if (!existing) {
    return { error: "Not found", status: 404 } as const;
  }

  await db.delete(helpArticle).where(eq(helpArticle.id, id));

  void audit({
    action: "article.deleted",
    actorId: authorId,
    actorEmail: authorEmail,
    entityType: "help_article",
    entityId: id,
    description: `Admin deleted help article "${existing.title}"`,
  });

  return { ok: true };
}
