import { eq } from "drizzle-orm";
import { taskDependency } from "@/db/schema";
import { db } from "@/lib/db";

// Kept in its own small module so the dependency action and the link service
// both use it without one importing the other's graph.

// DFS cycle detection: returns true if adding taskId -> dependsOnTaskId would create a cycle
export async function wouldCreateCycle(
  taskId: string,
  dependsOnTaskId: string
): Promise<boolean> {
  const visited = new Set<string>();
  const queue = [dependsOnTaskId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === taskId) {
      return true;
    }
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    const deps = await db
      .select({ dependsOnTaskId: taskDependency.dependsOnTaskId })
      .from(taskDependency)
      .where(eq(taskDependency.taskId, current));

    queue.push(...deps.map((d) => d.dependsOnTaskId));
  }
  return false;
}
