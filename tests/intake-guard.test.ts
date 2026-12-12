import { describe, expect, it } from "vitest";
import {
  INTAKE_HONEYPOT_FIELD,
  PUBLIC_INTAKE_GLOBAL_PER_HOUR,
  PUBLIC_INTAKE_PER_IP_PER_HOUR,
  allowPublicIntake,
  clientIpFromHeaders,
  createSlidingWindowLimiter,
  honeypotTripped,
} from "@/lib/intake-guard";

const HOUR = 60 * 60 * 1000;

describe("public intake abuse protection", () => {
  it("limits hits per key inside the window and frees them after it", () => {
    const limiter = createSlidingWindowLimiter(2, HOUR);
    const t0 = 1_000_000;
    expect(limiter.hit("a", t0)).toBe(true);
    expect(limiter.hit("a", t0 + 1)).toBe(true);
    expect(limiter.hit("a", t0 + 2)).toBe(false);
    expect(limiter.hit("b", t0 + 2)).toBe(true);
    expect(limiter.hit("a", t0 + HOUR + 1)).toBe(true);
  });

  it("caps anonymous submissions per IP and across all IPs", () => {
    // Far-future clock so this test's hits don't share a window with others.
    const t0 = 10 * 365 * 24 * HOUR;
    for (let i = 0; i < PUBLIC_INTAKE_PER_IP_PER_HOUR; i++) {
      expect(allowPublicIntake("203.0.113.7", t0 + i)).toBe(true);
    }
    expect(allowPublicIntake("203.0.113.7", t0 + 100)).toBe(false);

    // Spoofed/rotating IPs still hit the global cap.
    let allowed = PUBLIC_INTAKE_PER_IP_PER_HOUR;
    for (let i = 0; i < PUBLIC_INTAKE_GLOBAL_PER_HOUR; i++) {
      if (allowPublicIntake(`198.51.100.${i}`, t0 + 200 + i)) allowed++;
    }
    expect(allowed).toBe(PUBLIC_INTAKE_GLOBAL_PER_HOUR);
    expect(allowPublicIntake("192.0.2.1", t0 + 1_000)).toBe(false);

    // A fresh hour starts over.
    expect(allowPublicIntake("192.0.2.1", t0 + HOUR + 2_000)).toBe(true);
  });

  it("detects a filled honeypot field", () => {
    const clean = new FormData();
    clean.set("title", "Fall picnic");
    expect(honeypotTripped(clean)).toBe(false);

    const empty = new FormData();
    empty.set(INTAKE_HONEYPOT_FIELD, "  ");
    expect(honeypotTripped(empty)).toBe(false);

    const bot = new FormData();
    bot.set(INTAKE_HONEYPOT_FIELD, "https://spam.example");
    expect(honeypotTripped(bot)).toBe(true);
  });

  it("reads the client IP from proxy headers", () => {
    expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
    expect(clientIpFromHeaders(new Headers({ "x-real-ip": "203.0.113.10" }))).toBe("203.0.113.10");
    expect(clientIpFromHeaders(new Headers())).toBe("unknown");
  });
});
