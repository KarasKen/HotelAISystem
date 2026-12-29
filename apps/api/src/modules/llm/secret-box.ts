import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { loadApiEnv } from "@hotel/config";

const ALGO = "aes-256-gcm";

function keyFromSecret(): Buffer {
  const env = loadApiEnv();
  return createHash("sha256").update(`llm-provider:${env.JWT_ACCESS_SECRET}`).digest();
}

/** Encrypt API key at rest. Returns base64(iv.tag.ciphertext). */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, keyFromSecret(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decryptSecret(payload: string): string {
  const buf = Buffer.from(payload, "base64");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv(ALGO, keyFromSecret(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function maskSecret(last4: string | null | undefined): string | null {
  if (!last4) return null;
  return `****${last4}`;
}
