import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const SECRET = "unit-test-secret-0123456789abcdef0123";

vi.mock("@/lib/env", () => ({ env: { APP_SECRET: "unit-test-secret-0123456789abcdef0123" } }));

import { decryptSecret, encryptSecret } from "@/lib/crypto";

describe("encryptSecret / decryptSecret", () => {
  it("round-trips", () => {
    const encrypted = encryptSecret("smtp-pass");
    expect(encrypted).toMatch(/^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(decryptSecret(encrypted)).toBe("smtp-pass");
  });

  it("decrypts a ciphertext written by the previous implementation", () => {
    // Built exactly as the code before the tag-length pin did: no cipher options.
    const key = createHash("sha256").update(SECRET).digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([cipher.update("old-secret", "utf8"), cipher.final()]);
    const legacy = [iv, cipher.getAuthTag(), ct]
      .map((b) => b.toString("hex"))
      .join(":");

    expect(decryptSecret(legacy)).toBe("old-secret");
  });

  it("rejects a truncated tag", () => {
    const [iv, tag, ct] = encryptSecret("smtp-pass").split(":");
    const truncated = [iv, tag.slice(0, 16), ct].join(":");

    expect(() => decryptSecret(truncated)).toThrow();
  });

  it("rejects a tampered ciphertext", () => {
    const [iv, tag, ct] = encryptSecret("smtp-pass").split(":");
    const last = ct.slice(-1) === "0" ? "1" : "0";
    const tampered = [iv, tag, ct.slice(0, -1) + last].join(":");

    expect(() => decryptSecret(tampered)).toThrow();
  });

  it("rejects malformed input", () => {
    const [, tag, ct] = encryptSecret("smtp-pass").split(":");

    for (const bad of [
      "abc",
      "a:b",
      "00:00:00:00",
      ["00".repeat(8), tag, ct].join(":"),
    ]) {
      expect(() => decryptSecret(bad)).toThrow("Malformed encrypted secret");
    }
  });
});
