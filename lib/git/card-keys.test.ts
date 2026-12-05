import { describe, expect, it } from "vitest";
import {
  CARD_KEY_PREFIX_ERROR,
  CARD_KEY_PREFIX_PATTERN,
  extractCardKeys,
  extractClosingKeys,
  formatCardKey,
  MAX_CARD_KEYS,
  normalizeCardKeyPrefix,
} from "@/lib/git/card-keys";

describe("card keys", () => {
  it("matches KAN-12 in feature/kan-12-login, a title and a body", () => {
    expect(extractCardKeys("KAN", ["feature/kan-12-login"])).toEqual([12]);
    expect(extractCardKeys("KAN", ["Fix the login (KAN-7)"])).toEqual([7]);
    expect(
      extractCardKeys("KAN", ["Title", "Body mentions kan-3 and KAN-4."])
    ).toEqual([3, 4]);
    expect(
      extractCardKeys("KAN", ["feature/kan-12-login", "KAN-12 again"])
    ).toEqual([12]);
  });

  it("does not match XKAN-12, KAN-12a or KAN-", () => {
    expect(extractCardKeys("KAN", ["XKAN-12"])).toEqual([]);
    expect(extractCardKeys("KAN", ["KAN-12a"])).toEqual([]);
    expect(extractCardKeys("KAN", ["KAN-"])).toEqual([]);
    expect(extractCardKeys("KAN", ["KAN-1234567890"])).toEqual([]);
    expect(extractCardKeys("KAN", ["OTHER-12"])).toEqual([]);
  });

  it("does not match a key written with the Kelvin sign (U+212A) for K", () => {
    const kelvin = String.fromCodePoint(0x21_2a);
    expect(kelvin).not.toBe("K");
    expect(extractCardKeys("KAN", [`${kelvin}AN-12`])).toEqual([]);
    expect(extractClosingKeys("KAN", `fixes ${kelvin}AN-12`)).toEqual([]);
  });

  it("drops leading zeros and duplicates and caps at 10", () => {
    expect(extractCardKeys("KAN", ["KAN-007 KAN-7 kan-0007"])).toEqual([7]);
    const many = Array.from({ length: 15 }, (_, i) => `KAN-${i + 1}`).join(" ");
    const keys = extractCardKeys("KAN", [many]);
    expect(keys).toHaveLength(MAX_CARD_KEYS);
    expect(keys).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(extractCardKeys("KAN", [many], 3)).toEqual([1, 2, 3]);
  });

  it("ignores key zero", () => {
    expect(extractCardKeys("KAN", ["KAN-0 KAN-00"])).toEqual([]);
  });

  it("returns nothing for a prefix that is not 2 to 10 letters", () => {
    expect(extractCardKeys("K", ["K-1"])).toEqual([]);
    expect(extractCardKeys("KA.", ["KA.-1"])).toEqual([]);
    expect(extractCardKeys("", ["-1"])).toEqual([]);
  });

  it("closing keywords: Fixes KAN-3, closes: kan-4, resolved KAN-5", () => {
    expect(
      extractClosingKeys("KAN", "Fixes KAN-3, closes: kan-4, resolved KAN-5")
    ).toEqual([3, 4, 5]);
    expect(extractClosingKeys("KAN", "Closed KAN-9 and fix KAN-10")).toEqual([
      9, 10,
    ]);
    expect(extractClosingKeys("KAN", "related to KAN-3")).toEqual([]);
    expect(extractClosingKeys("KAN", "prefixes KAN-3")).toEqual([]);
    expect(extractClosingKeys("KAN", "fixes XKAN-3")).toEqual([]);
  });

  it("a prefix needs 2 to 10 letters", () => {
    expect(normalizeCardKeyPrefix(" kan ")).toBe("KAN");
    expect(normalizeCardKeyPrefix("AB")).toBe("AB");
    expect(normalizeCardKeyPrefix("ABCDEFGHIJ")).toBe("ABCDEFGHIJ");
    expect(normalizeCardKeyPrefix("A")).toBeNull();
    expect(normalizeCardKeyPrefix("ABCDEFGHIJK")).toBeNull();
    expect(normalizeCardKeyPrefix("KA1")).toBeNull();
    expect(normalizeCardKeyPrefix("K N")).toBeNull();
    expect(normalizeCardKeyPrefix("")).toBeNull();
    expect(CARD_KEY_PREFIX_PATTERN.test("KAN")).toBe(true);
    expect(CARD_KEY_PREFIX_ERROR).toBe(
      "The card key prefix is 2 to 10 letters A to Z, for example KAN."
    );
  });

  it("formats a key as PREFIX-number", () => {
    expect(formatCardKey("KAN", 123)).toBe("KAN-123");
  });
});
