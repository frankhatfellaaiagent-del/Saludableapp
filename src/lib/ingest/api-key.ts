import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Ingestion API keys look like `fi_<prefix>_<secret>`.
 * Only the SHA-256 hash is stored; the key is shown once at creation.
 */
export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const prefix = randomBytes(4).toString("hex");
  const secret = randomBytes(24).toString("base64url");
  const key = `fi_${prefix}_${secret}`;
  return { key, prefix, hash: hashApiKey(key) };
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function parseApiKey(header: string | null): { key: string; prefix: string } | null {
  const match = header?.match(/^Bearer\s+(fi_([0-9a-f]{8})_[A-Za-z0-9_-]{20,})$/);
  return match ? { key: match[1], prefix: match[2] } : null;
}

export function verifyApiKey(key: string, storedHash: string): boolean {
  const a = Buffer.from(hashApiKey(key), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
