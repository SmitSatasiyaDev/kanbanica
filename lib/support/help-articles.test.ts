import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  inserted: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [] }) }),
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        h.inserted.push(row);
        return { returning: async () => [row] };
      },
    }),
  },
}));

import { createHelpArticle } from "./help-articles";

const base = {
  title: "Invite your team",
  category: "Getting started",
  body: "Text",
  authorId: "a1",
  authorEmail: "a@x.io",
};

describe("createHelpArticle", () => {
  beforeEach(() => {
    h.inserted.length = 0;
  });

  it("stores a published article with a publish time", async () => {
    await createHelpArticle({ ...base, isPublished: true });

    expect(h.inserted[0]).toMatchObject({ isPublished: true });
    expect(h.inserted[0].publishedAt).toBeInstanceOf(Date);
  });

  it("stores a draft without a publish time by default", async () => {
    await createHelpArticle(base);

    expect(h.inserted[0]).toMatchObject({ isPublished: false });
    expect(h.inserted[0].publishedAt).toBeNull();
  });
});
