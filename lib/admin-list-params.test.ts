import { describe, expect, it } from "vitest";
import {
  ADMIN_LIST_PAGE_SIZE,
  parseAdminListParams,
} from "@/lib/admin-list-params";

const parse = (query: string) =>
  parseAdminListParams(new URLSearchParams(query));

describe("parseAdminListParams: page", () => {
  it("defaults to page 1 with no offset", () => {
    expect(parse("")).toEqual({
      offset: 0,
      page: 1,
      pageSize: ADMIN_LIST_PAGE_SIZE,
      search: "",
    });
  });

  it("reads a plain page number into a page-size offset", () => {
    expect(parse("page=3")).toMatchObject({ offset: 100, page: 3 });
  });

  it.each([
    ["letters", "abc"],
    ["a float", "1.5"],
    ["a negative number", "-2"],
    ["zero", "0"],
    ["a sign", "+4"],
    ["an exponent", "1e3"],
    ["a huge number", "99999999999999999999"],
    ["more than a million", "1000001"],
    ["empty", ""],
    ["a space", "%203"],
  ])("falls back to page 1 for %s", (_label, value) => {
    // `?page=abc` used to reach SQL as OFFSET NaN and answer 500.
    expect(parse(`page=${value}`)).toMatchObject({ offset: 0, page: 1 });
  });

  it("accepts the largest allowed page", () => {
    expect(parse("page=1000000")).toMatchObject({ page: 1_000_000 });
  });

  it("takes the first value of a repeated parameter", () => {
    expect(parse("page=2&page=9")).toMatchObject({ page: 2 });
  });
});

describe("parseAdminListParams: search", () => {
  it("trims the text", () => {
    expect(parse("search=%20%20hello%20").search).toBe("hello");
  });

  it("strips control characters, NUL included (Postgres refuses a NUL)", () => {
    expect(parse("search=a%00b%07c%0Ad%09e%7Ff").search).toBe("abcdef");
  });

  it("caps the length at 100 characters", () => {
    expect(parse(`search=${"x".repeat(500)}`).search).toHaveLength(100);
  });

  it("keeps % and _ for the caller to escape", () => {
    expect(parse("search=50%25_off").search).toBe("50%_off");
  });

  it("is empty when only control characters were sent", () => {
    expect(parse("search=%00%01").search).toBe("");
  });
});
