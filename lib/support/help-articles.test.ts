import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  inserted: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
  insertError: null as unknown,
  updateError: null as unknown,
  // Rows the next select() calls return, in order.
  selects: [] as unknown[][],
}));

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => h.selects.shift() ?? [] }),
      }),
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        h.inserted.push(row);
        return {
          returning: async () => {
            if (h.insertError) {
              throw h.insertError;
            }
            return [row];
          },
        };
      },
    }),
    update: () => ({
      set: (row: Record<string, unknown>) => {
        h.updated.push(row);
        return {
          where: () => ({
            returning: async () => {
              if (h.updateError) {
                throw h.updateError;
              }
              return [{ title: "T", ...row }];
            },
          }),
        };
      },
    }),
  },
}));

import { createHelpArticle, updateHelpArticle } from "./help-articles";

const base = {
  title: "Invite your team",
  category: "Getting started",
  body: "Text",
  authorId: "a1",
  authorEmail: "a@x.io",
};

const uniqueViolation = () =>
  Object.assign(new Error("duplicate key value"), { code: "23505" });

describe("createHelpArticle", () => {
  beforeEach(() => {
    h.inserted.length = 0;
    h.updated.length = 0;
    h.insertError = null;
    h.updateError = null;
    h.selects.length = 0;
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

  it("falls back to an id-based slug when the title has no ASCII letters", async () => {
    await createHelpArticle({ ...base, title: "日本語のヘルプ" });

    const slug = h.inserted[0].slug as string;
    expect(slug).toBe(`article-${h.inserted[0].id}`);
  });

  it("falls back to the id slug for a title of only symbols", async () => {
    await createHelpArticle({ ...base, title: "???" });

    expect(String(h.inserted[0].slug)).toMatch(/^article-/);
  });

  it("answers 409 when the slug check passes but the insert hits the unique index", async () => {
    h.insertError = uniqueViolation();

    const res = await createHelpArticle(base);

    expect(res).toEqual({ error: "Slug already in use", status: 409 });
  });

  it("finds the unique violation when the driver wraps it in a cause", async () => {
    h.insertError = Object.assign(new Error("Failed query"), {
      cause: uniqueViolation(),
    });

    const res = await createHelpArticle(base);

    expect(res).toMatchObject({ status: 409 });
  });

  it("lets any other database error through", async () => {
    h.insertError = new Error("connection lost");

    await expect(createHelpArticle(base)).rejects.toThrow("connection lost");
  });
});

describe("updateHelpArticle", () => {
  beforeEach(() => {
    h.updated.length = 0;
    h.updateError = null;
    h.selects.length = 0;
  });

  it("answers 409 when the update hits the unique slug index", async () => {
    h.selects.push([{ id: "h1", slug: "old", isPublished: false }]);
    h.updateError = uniqueViolation();

    const res = await updateHelpArticle({
      id: "h1",
      updates: { title: "New title" },
      authorId: "a1",
      authorEmail: "a@x.io",
    });

    expect(res).toEqual({ error: "Slug already in use", status: 409 });
  });
});
