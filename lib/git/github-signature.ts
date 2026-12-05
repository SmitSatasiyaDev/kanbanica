import { createHmac, timingSafeEqual } from "node:crypto";

// `X-Hub-Signature-256` is `sha256=` plus the 64 hex digits of the HMAC-SHA256
// of the raw request body, keyed by the webhook secret.
const SIGNATURE_PATTERN = /^sha256=([0-9a-fA-F]{64})$/u;

// True when `header` is the signature of `rawBody` under any of `secrets` (the
// current secret, then the previous one while its grace period lasts). The HMAC
// is over the raw bytes as received, never over re-serialized JSON. Both sides
// are 32-byte buffers, compared with timingSafeEqual after the length and hex
// check, so a wrong value reveals nothing through timing.
export function verifyGithubSignature(
  rawBody: Uint8Array,
  header: string | null,
  secrets: readonly string[]
): boolean {
  const match = header === null ? null : SIGNATURE_PATTERN.exec(header);
  if (!match) {
    return false;
  }
  const given = Buffer.from(match[1], "hex");
  if (given.length !== 32) {
    return false;
  }
  let valid = false;
  for (const secret of secrets) {
    const expected = createHmac("sha256", secret).update(rawBody).digest();
    // Every secret is checked, so which one matched is not a timing signal.
    if (timingSafeEqual(expected, given)) {
      valid = true;
    }
  }
  return valid;
}
