import { afterEach, describe, expect, it, vi } from "vitest";

// The sync entry points are exported from "use server" modules, so they are
// callable server actions; they must refuse callers without CRON_SECRET.
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/db", () => ({
  db: {
    recurringSeries: {
      findMany: async () => {
        throw new Error("database should not be reached");
      },
    },
  },
}));

import { cronSecretMatches } from "@/lib/cron-auth";
import { generateAllSeries } from "@/actions/recurring";
import { syncApprovedPcoEvents } from "@/actions/pco";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("cron secret checks", () => {
  it("matches only the configured secret", () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    expect(cronSecretMatches("s3cret-value")).toBe(true);
    expect(cronSecretMatches("s3cret-valu")).toBe(false);
    expect(cronSecretMatches("")).toBe(false);
    expect(cronSecretMatches(null)).toBe(false);
  });

  it("is closed when CRON_SECRET is unset", () => {
    vi.stubEnv("CRON_SECRET", "");
    expect(cronSecretMatches("")).toBe(false);
    expect(cronSecretMatches("anything")).toBe(false);
  });

  it("refuses to run the sync actions without the secret", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    await expect(generateAllSeries("wrong")).rejects.toThrow("Unauthorized");
    await expect(syncApprovedPcoEvents("wrong")).rejects.toThrow("Unauthorized");
  });
});
