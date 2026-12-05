import { beforeEach, describe, expect, it, vi } from "vitest";

// Each select answers with the dependsOn rows of one task, in the order the
// walk visits tasks.
const h = vi.hoisted(() => ({ queue: [] as { dependsOnTaskId: string }[][] }));

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: () => ({
        where: () => Promise.resolve(h.queue.shift() ?? []),
      }),
    })),
  },
}));

import { db } from "@/lib/db";
import { wouldCreateCycle } from "@/lib/task-dependency-cycle";

const deps = (...ids: string[]) =>
  ids.map((dependsOnTaskId) => ({ dependsOnTaskId }));

beforeEach(() => {
  h.queue.length = 0;
  vi.clearAllMocks();
});

describe("wouldCreateCycle", () => {
  it("is true when the new dependency points straight back", async () => {
    // Adding A -> B: walk from B; B depends on A.
    h.queue.push(deps("A"));
    expect(await wouldCreateCycle("A", "B")).toBe(true);
  });

  it("is true for a longer chain back to the task", async () => {
    // B -> C -> A
    h.queue.push(deps("C"), deps("A"));
    expect(await wouldCreateCycle("A", "B")).toBe(true);
  });

  it("is false when the walk never reaches the task", async () => {
    h.queue.push(deps("C"), deps(), []);
    expect(await wouldCreateCycle("A", "B")).toBe(false);
  });

  it("visits a shared dependency once", async () => {
    // B -> C and B -> D, both -> E: E is read once.
    h.queue.push(deps("C", "D"), deps("E"), deps("E"), deps());
    expect(await wouldCreateCycle("A", "B")).toBe(false);
    expect(vi.mocked(db.select)).toHaveBeenCalledTimes(4);
  });

  it("is true for a task that depends on itself", async () => {
    expect(await wouldCreateCycle("A", "A")).toBe(true);
    expect(vi.mocked(db.select)).not.toHaveBeenCalled();
  });
});
