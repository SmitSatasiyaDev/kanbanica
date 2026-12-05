import { and, asc, eq, inArray } from "drizzle-orm";
import { list, space } from "@/db/schema";
import { db } from "@/lib/db";
import { firstListOrder } from "@/lib/list-order";
import { getAccessibleSpaceIds } from "@/lib/permissions";

export type StatusCopySource = {
  id: string;
  name: string;
  logoEmoji: string | null;
  firstListName: string;
};

// The projects the user can open that have a list, for the "Copy from"
// choices of the create project and create list dialogs. The first list is the
// one `statusSeedsFromProject` copies: the same order (order index, creation,
// id), archived lists left out.
export async function loadStatusCopySources(
  userId: string,
  workspaceId: string
): Promise<StatusCopySource[]> {
  const spaceIds = await getAccessibleSpaceIds(userId, workspaceId);
  if (spaceIds.length === 0) {
    return [];
  }

  const [spaces, lists] = await Promise.all([
    db
      .select({
        id: space.id,
        name: space.name,
        logoEmoji: space.logoEmoji,
      })
      .from(space)
      .where(and(inArray(space.id, spaceIds), eq(space.isArchived, false)))
      .orderBy(asc(space.orderIndex), asc(space.createdAt)),
    db
      .select({ spaceId: list.spaceId, name: list.name })
      .from(list)
      .where(and(inArray(list.spaceId, spaceIds), eq(list.isArchived, false)))
      .orderBy(...firstListOrder()),
  ]);

  const firstListBySpace = new Map<string, string>();
  for (const l of lists) {
    if (!firstListBySpace.has(l.spaceId)) {
      firstListBySpace.set(l.spaceId, l.name);
    }
  }

  return spaces.flatMap((s) => {
    const firstListName = firstListBySpace.get(s.id);
    return firstListName ? [{ ...s, firstListName }] : [];
  });
}
