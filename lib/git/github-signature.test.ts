import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ timingSafeEqual: vi.fn() }));

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  h.timingSafeEqual.mockImplementation(actual.timingSafeEqual);
  return { ...actual, timingSafeEqual: h.timingSafeEqual };
});

import { verifyGithubSignature } from "./github-signature";

const enc = new TextEncoder();

// The example from GitHub's "Validating webhook deliveries" page.
const DOC_SECRET = "It's a Secret to Everybody";
const DOC_BODY = enc.encode("Hello, World!");
const DOC_HEADER =
  "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";

function sign(secret: string, body: Uint8Array): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

describe("verifyGithubSignature", () => {
  it("accepts GitHub's documented example", () => {
    expect(verifyGithubSignature(DOC_BODY, DOC_HEADER, [DOC_SECRET])).toBe(
      true
    );
  });

  it("rejects a wrong secret, a wrong length, a non-hex value and a missing prefix", () => {
    expect(verifyGithubSignature(DOC_BODY, DOC_HEADER, ["another secret"])).toBe(
      false
    );
    // Wrong length: 62 hex characters.
    expect(verifyGithubSignature(DOC_BODY, DOC_HEADER.slice(0, -2), [DOC_SECRET])).toBe(
      false
    );
    // 64 characters, but not hex.
    expect(
      verifyGithubSignature(DOC_BODY, `sha256=${"z".repeat(64)}`, [DOC_SECRET])
    ).toBe(false);
    // The digest without the prefix, and with the old sha1 prefix.
    expect(
      verifyGithubSignature(DOC_BODY, DOC_HEADER.slice("sha256=".length), [
        DOC_SECRET,
      ])
    ).toBe(false);
    expect(
      verifyGithubSignature(
        DOC_BODY,
        DOC_HEADER.replace("sha256=", "sha1="),
        [DOC_SECRET]
      )
    ).toBe(false);
    expect(verifyGithubSignature(DOC_BODY, null, [DOC_SECRET])).toBe(false);
    expect(verifyGithubSignature(DOC_BODY, "", [DOC_SECRET])).toBe(false);
  });

  it("rejects a body that changed by one byte", () => {
    expect(
      verifyGithubSignature(enc.encode("Hello, World?"), DOC_HEADER, [
        DOC_SECRET,
      ])
    ).toBe(false);
  });

  it("accepts the previous secret", () => {
    const header = sign("old-secret", DOC_BODY);
    expect(
      verifyGithubSignature(DOC_BODY, header, ["new-secret", "old-secret"])
    ).toBe(true);
    expect(verifyGithubSignature(DOC_BODY, header, ["new-secret"])).toBe(
      false
    );
  });

  it("refuses everything when there is no secret", () => {
    expect(verifyGithubSignature(DOC_BODY, DOC_HEADER, [])).toBe(false);
  });

  it("uses timingSafeEqual on two 32-byte buffers", () => {
    h.timingSafeEqual.mockClear();
    verifyGithubSignature(DOC_BODY, DOC_HEADER, [DOC_SECRET]);
    expect(h.timingSafeEqual).toHaveBeenCalledTimes(1);
    const [a, b] = h.timingSafeEqual.mock.calls[0] as [Buffer, Buffer];
    expect(a.length).toBe(32);
    expect(b.length).toBe(32);
  });

  it("never calls timingSafeEqual with a header of the wrong length", () => {
    h.timingSafeEqual.mockClear();
    verifyGithubSignature(DOC_BODY, "sha256=abcd", [DOC_SECRET]);
    expect(h.timingSafeEqual).not.toHaveBeenCalled();
  });
});
