import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time check of a caller-supplied value against CRON_SECRET.
 * Returns false when CRON_SECRET is unset (cron entry points are then closed).
 */
export function cronSecretMatches(provided: string | null | undefined): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || typeof provided !== "string" || !provided) return false;
  // Hash both sides so the comparison is fixed-length and constant-time.
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
