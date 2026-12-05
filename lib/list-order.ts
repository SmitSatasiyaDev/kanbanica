import { asc } from "drizzle-orm";
import { list } from "@/db/schema";

// The order that makes the first row per project its first list: the one
// "copy statuses from" reads (`statusSeedsFromProject`). Every reader of "the
// first list of a project" uses this, so the copy source shown in a dialog is
// the list that is copied. A function, so the columns are read when called.
export function firstListOrder() {
  return [asc(list.orderIndex), asc(list.createdAt), asc(list.id)];
}
