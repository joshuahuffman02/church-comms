/**
 * Abuse protection for the PUBLIC (signed-out) intake form.
 *
 * Every anonymous submission creates a Request, generates its deliverables,
 * and emails the typed address. Without limits a script could fill the
 * database and use the church's SMTP account to mail arbitrary addresses.
 *
 * Signed-in users are never limited here. Counters live in memory, which fits
 * the single long-running Node process this app is deployed as (PM2, systemd,
 * or Docker); they reset on restart.
 */

/** Hidden form field real people never see or fill in. */
export const INTAKE_HONEYPOT_FIELD = "website";

const HOUR_MS = 60 * 60 * 1000;

/** Anonymous submissions allowed per client IP per hour (a church office may share one IP). */
export const PUBLIC_INTAKE_PER_IP_PER_HOUR = 10;
/** Anonymous submissions allowed per hour across all clients (also caps spoofed IPs). */
export const PUBLIC_INTAKE_GLOBAL_PER_HOUR = 40;

const MAX_TRACKED_KEYS = 5_000;

export type SlidingWindowLimiter = {
  /** Records a hit and returns true if `key` is still within its limit. */
  hit(key: string, now?: number): boolean;
  /** True if one more hit for `key` would be allowed (records nothing). */
  allows(key: string, now?: number): boolean;
};

export function createSlidingWindowLimiter(limit: number, windowMs: number): SlidingWindowLimiter {
  const hits = new Map<string, number[]>();

  function recent(key: string, now: number): number[] {
    const kept = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (kept.length > 0) hits.set(key, kept);
    else hits.delete(key);
    return kept;
  }

  return {
    allows(key, now = Date.now()) {
      return recent(key, now).length < limit;
    },
    hit(key, now = Date.now()) {
      const kept = recent(key, now);
      if (kept.length >= limit) return false;
      if (!hits.has(key) && hits.size >= MAX_TRACKED_KEYS) {
        const oldest = hits.keys().next().value;
        if (oldest !== undefined) hits.delete(oldest);
      }
      hits.set(key, [...kept, now]);
      return true;
    },
  };
}

const perIp = createSlidingWindowLimiter(PUBLIC_INTAKE_PER_IP_PER_HOUR, HOUR_MS);
const allClients = createSlidingWindowLimiter(PUBLIC_INTAKE_GLOBAL_PER_HOUR, HOUR_MS);

/**
 * Records one anonymous submission from `ip`. Returns false (and records
 * nothing) when the per-IP or the global hourly limit is already reached.
 */
export function allowPublicIntake(ip: string, now = Date.now()): boolean {
  if (!perIp.allows(ip, now) || !allClients.allows("all", now)) return false;
  perIp.hit(ip, now);
  allClients.hit("all", now);
  return true;
}

/** True if the hidden honeypot field was filled in (a bot, not a person). */
export function honeypotTripped(fd: FormData): boolean {
  return String(fd.get(INTAKE_HONEYPOT_FIELD) ?? "").trim() !== "";
}

/**
 * Best-effort client IP from proxy headers. Only meaningful behind a reverse
 * proxy that sets these headers; the global limit still applies either way.
 */
export function clientIpFromHeaders(headers: Pick<Headers, "get">): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  return headers.get("x-real-ip")?.trim() || "unknown";
}
