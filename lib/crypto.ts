import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { env } from "@/lib/env";

const ALGO = "aes-256-gcm";

const IV_BYTES = 12;
const TAG_BYTES = 16;

// Derives the AES key from APP_SECRET with SHA-256. APP_SECRET is also Better
// Auth's signing secret, so rotating it both signs everyone out and makes these
// values unreadable (re-enter them in Settings → Integrations).
function getKey(): Buffer {
  return createHash("sha256").update(env.APP_SECRET).digest();
}

/** Encrypts a secret for storage (SMTP password, OAuth client secret, storage access keys, VAPID private key). */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGO, getKey(), iv, {
    authTagLength: TAG_BYTES,
  });
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return [iv, authTag, ciphertext].map((b) => b.toString("hex")).join(":");
}

/** Reverses encryptSecret(). */
export function decryptSecret(encrypted: string): string {
  const parts = encrypted.split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted secret");
  }
  const [ivHex, authTagHex, ciphertextHex] = parts;
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const ciphertext = Buffer.from(ciphertextHex, "hex");
  if (iv.length !== IV_BYTES || authTag.length !== TAG_BYTES) {
    throw new Error("Malformed encrypted secret");
  }
  const decipher = createDecipheriv(ALGO, getKey(), iv, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAuthTag(authTag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}
