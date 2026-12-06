import { describe, expect, it } from "vitest";
import { articleBodyToText, parseArticleBody } from "./article-body";

describe("parseArticleBody", () => {
  it("sends plain text as a string", () => {
    expect(parseArticleBody("Share a link.")).toBe("Share a link.");
  });

  it("parses JSON objects and arrays so an edit keeps the stored shape", () => {
    expect(parseArticleBody('{"type":"doc"}')).toEqual({ type: "doc" });
    expect(parseArticleBody('  [{"type":"p"}]  ')).toEqual([{ type: "p" }]);
  });

  it("keeps text that only looks like JSON as a string", () => {
    expect(parseArticleBody("{not json")).toBe("{not json");
    expect(parseArticleBody("[1, 2")).toBe("[1, 2");
    expect(parseArticleBody("Use {braces} here")).toBe("Use {braces} here");
  });

  it("keeps JSON scalars as text", () => {
    expect(parseArticleBody("42")).toBe("42");
    expect(parseArticleBody('"quoted"')).toBe('"quoted"');
    expect(parseArticleBody("null")).toBe("null");
  });
});

describe("articleBodyToText", () => {
  it("round-trips an object body through the editor", () => {
    const body = { type: "doc", content: [{ type: "p" }] };
    expect(parseArticleBody(articleBodyToText(body))).toEqual(body);
  });

  it("leaves a string body as it is", () => {
    expect(articleBodyToText("Plain")).toBe("Plain");
  });
});
