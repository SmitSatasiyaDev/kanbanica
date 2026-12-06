import { describe, expect, it } from "vitest";
import { canForceDelete } from "./force-delete";

describe("canForceDelete", () => {
  it("needs the exact name", () => {
    expect(canForceDelete("Acme", "Acme")).toBe(true);
    expect(canForceDelete(" Acme", "Acme")).toBe(false);
    expect(canForceDelete("Acme ", "Acme")).toBe(false);
    expect(canForceDelete("acme", "Acme")).toBe(false);
    expect(canForceDelete("", "")).toBe(false);
  });
});
