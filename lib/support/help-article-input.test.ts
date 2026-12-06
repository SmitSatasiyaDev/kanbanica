import { describe, expect, it } from "vitest";
import {
  HELP_ARTICLE_LIMITS,
  validateHelpArticleInput,
} from "./help-article-input";

const valid = {
  title: "Invite your team",
  category: "Getting started",
  body: "Share an invite link.",
};

describe("validateHelpArticleInput (create)", () => {
  it("accepts a minimal article and trims the text fields", () => {
    const res = validateHelpArticleInput(
      { ...valid, title: "  Invite your team  ", slug: " invite " },
      "create"
    );
    expect(res).toEqual({
      ok: true,
      value: {
        title: "Invite your team",
        slug: "invite",
        category: "Getting started",
        body: "Share an invite link.",
      },
    });
  });

  it("treats a blank or missing slug as absent", () => {
    for (const slug of [undefined, "", "   "]) {
      const res = validateHelpArticleInput({ ...valid, slug }, "create");
      expect(res.ok && "slug" in res.value).toBe(false);
    }
  });

  it("requires title, category and body", () => {
    for (const key of ["title", "category", "body"] as const) {
      const input: Record<string, unknown> = { ...valid };
      delete input[key];
      expect(validateHelpArticleInput(input, "create").ok).toBe(false);
    }
  });

  it("refuses wrong types and blank strings", () => {
    const bad: Record<string, unknown>[] = [
      { ...valid, title: 5 },
      { ...valid, title: "   " },
      { ...valid, category: ["x"] },
      { ...valid, category: "" },
      { ...valid, slug: 7 },
      { ...valid, body: null },
      { ...valid, body: "   " },
      { ...valid, body: 12 },
      { ...valid, isPublished: "true" },
      { ...valid, isPublished: 1 },
      { ...valid, isPublished: null },
    ];
    for (const input of bad) {
      const res = validateHelpArticleInput(input, "create");
      expect(res.ok, JSON.stringify(input)).toBe(false);
    }
  });

  it("accepts a JSON object or array body", () => {
    expect(
      validateHelpArticleInput({ ...valid, body: { type: "doc" } }, "create").ok
    ).toBe(true);
    expect(
      validateHelpArticleInput({ ...valid, body: [{ type: "p" }] }, "create").ok
    ).toBe(true);
  });

  it("passes isPublished through", () => {
    const res = validateHelpArticleInput(
      { ...valid, isPublished: true },
      "create"
    );
    expect(res.ok && res.value.isPublished).toBe(true);
  });

  it("enforces the length caps", () => {
    const over = (n: number) => "a".repeat(n + 1);
    const cases: Record<string, unknown>[] = [
      { ...valid, title: over(HELP_ARTICLE_LIMITS.title) },
      { ...valid, slug: over(HELP_ARTICLE_LIMITS.slug) },
      { ...valid, category: over(HELP_ARTICLE_LIMITS.category) },
      { ...valid, body: over(HELP_ARTICLE_LIMITS.body) },
      { ...valid, body: { text: over(HELP_ARTICLE_LIMITS.body) } },
    ];
    for (const input of cases) {
      const res = validateHelpArticleInput(input, "create");
      expect(res.ok).toBe(false);
    }
    const atLimit = validateHelpArticleInput(
      {
        title: "a".repeat(HELP_ARTICLE_LIMITS.title),
        category: "a".repeat(HELP_ARTICLE_LIMITS.category),
        slug: "a".repeat(HELP_ARTICLE_LIMITS.slug),
        body: "a".repeat(HELP_ARTICLE_LIMITS.body),
      },
      "create"
    );
    expect(atLimit.ok).toBe(true);
  });

  it("caps are 200 / 100 / 100 / 100,000", () => {
    expect(HELP_ARTICLE_LIMITS).toEqual({
      title: 200,
      slug: 100,
      category: 100,
      body: 100_000,
    });
  });
});

describe("validateHelpArticleInput (update)", () => {
  it("accepts any subset and ignores unknown keys", () => {
    const res = validateHelpArticleInput(
      { isPublished: true, authorId: "x", id: "y" },
      "update"
    );
    expect(res).toEqual({ ok: true, value: { isPublished: true } });
  });

  it("refuses an empty change set", () => {
    expect(validateHelpArticleInput({}, "update")).toEqual({
      ok: false,
      error: "Nothing to update",
    });
  });

  it("applies the same rules to each present key", () => {
    const bad: Record<string, unknown>[] = [
      { isPublished: "true" },
      { isPublished: null },
      { title: "" },
      { title: 3 },
      { category: "  " },
      { slug: "" },
      { slug: "   " },
      { body: null },
      { body: "" },
    ];
    for (const input of bad) {
      const res = validateHelpArticleInput(input, "update");
      expect(res.ok, JSON.stringify(input)).toBe(false);
    }
  });

  it("names the failing field in the error", () => {
    const res = validateHelpArticleInput({ title: "" }, "update");
    expect(res).toEqual({ ok: false, error: "Title is required" });
  });
});
