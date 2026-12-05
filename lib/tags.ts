import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, inArray } from "drizzle-orm";
import { tag } from "@/db/schema";
import { db } from "@/lib/db";

// Internal helpers, not server actions: the caller must authorize first.

export const TAG_COLORS = [
  "#6B7280",
  "#EF4444",
  "#F97316",
  "#EAB308",
  "#22C55E",
  "#14B8A6",
  "#3B82F6",
  "#8B5CF6",
  "#EC4899",
  "#F43F5E",
];

export function randomTagColor(): string {
  return TAG_COLORS[Math.floor(Math.random() * TAG_COLORS.length)];
}

// Resolves a batch of tag names to ids in one pass — case-insensitive match
// against existing workspace tags, creating any that don't exist yet. Used by
// the CSV importer (lib/import-export/bulk-import-tasks.ts) to resolve every
// unique tag name across an entire import in one go, rather than looping
// createTag/getWorkspaceTags per row. Mirrors createTag's own dedup/creation
// rules so a workspace member can always freely add tags this way.
export async function findOrCreateTagsByNames(
  workspaceId: string,
  names: string[]
): Promise<Map<string, string>> {
  const uniqueNames = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  const result = new Map<string, string>();
  if (uniqueNames.length === 0) {
    return result;
  }

  // Oldest first. Names are unique per workspace only by exact case, so "Bug"
  // and "bug" can both exist: the exact-case tag wins, else the oldest.
  const existing = await db
    .select({ id: tag.id, name: tag.name })
    .from(tag)
    .where(eq(tag.workspaceId, workspaceId))
    .orderBy(asc(tag.createdAt), asc(tag.id));
  const existingExact = new Map(existing.map((t) => [t.name, t.id]));
  const existingByLower = new Map<string, string>();
  for (const t of existing) {
    const key = t.name.toLowerCase();
    if (!existingByLower.has(key)) {
      existingByLower.set(key, t.id);
    }
  }

  const toCreate: { id: string; name: string }[] = [];
  for (const name of uniqueNames) {
    const found =
      existingExact.get(name) ?? existingByLower.get(name.toLowerCase());
    if (found) {
      result.set(name.toLowerCase(), found);
    } else if (
      !toCreate.some((c) => c.name.toLowerCase() === name.toLowerCase())
    ) {
      toCreate.push({ id: createId(), name });
    }
  }

  if (toCreate.length > 0) {
    // A parallel request may create the same name first. DO NOTHING keeps this
    // insert from failing on the unique name, and the re-select takes the ids
    // that really are in the table (ours, or the winner's).
    await db
      .insert(tag)
      .values(
        toCreate.map((t) => ({
          id: t.id,
          workspaceId,
          name: t.name,
          color: randomTagColor(),
        }))
      )
      .onConflictDoNothing();
    const stored = await db
      .select({ id: tag.id, name: tag.name })
      .from(tag)
      .where(
        and(
          eq(tag.workspaceId, workspaceId),
          inArray(
            tag.name,
            toCreate.map((t) => t.name)
          )
        )
      );
    const storedByName = new Map(stored.map((t) => [t.name, t.id]));
    for (const t of toCreate) {
      result.set(t.name.toLowerCase(), storedByName.get(t.name) ?? t.id);
    }
  }

  return result;
}
