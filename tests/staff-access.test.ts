import { beforeEach, describe, expect, it, vi } from "vitest";

// Server-side staff checks (defense in depth behind the proxy). The session
// and the user row are mocked; everything else is the real code.
const session = vi.hoisted(() => ({ email: null as string | null, roles: [] as string[] }));

vi.mock("@/lib/auth", () => ({
  auth: async () => (session.email ? { user: { email: session.email } } : null),
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: async () =>
        session.email
          ? { id: "u1", name: "Test User", email: session.email, roles: session.roles, active: true }
          : null,
    },
  },
}));

import { isStaff } from "@/lib/roles";
import { requireStaff, requireStaffPage, staffRouteGuard } from "@/lib/authz";
import { GET as bulletin } from "@/app/exports/bulletin/route";
import { GET as loop } from "@/app/exports/loop/route";
import { GET as video } from "@/app/exports/video/route";
import { GET as videoScript } from "@/app/exports/video-script/route";
import { GET as channel } from "@/app/exports/channel/[key]/route";

const exportCalls: Array<[string, () => Promise<Response>]> = [
  ["bulletin", () => bulletin(new Request("http://localhost/exports/bulletin"))],
  ["loop", () => loop(new Request("http://localhost/exports/loop"))],
  ["video", () => video(new Request("http://localhost/exports/video"))],
  ["video-script", () => videoScript(new Request("http://localhost/exports/video-script"))],
  [
    "channel",
    () =>
      channel(new Request("http://localhost/exports/channel/social"), {
        params: Promise.resolve({ key: "social" }),
      }),
  ],
];

function signIn(roles: string[] | null) {
  session.email = roles ? "person@example.org" : null;
  session.roles = roles ?? [];
}

describe("staff role model", () => {
  it("treats every internal role as staff and requesters as portal-only", () => {
    for (const role of ["admin", "editor", "viewer", "triager", "designer", "publisher", "approver"]) {
      expect(isStaff([role])).toBe(true);
    }
    expect(isStaff(["requester"])).toBe(false);
    expect(isStaff([])).toBe(false);
  });
});

describe("staff-only exports", () => {
  beforeEach(() => signIn(null));

  it.each(exportCalls)("%s rejects signed-out callers with 401", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(401);
  });

  it.each(exportCalls)("%s rejects Planning Center requesters with 403", async (_name, call) => {
    signIn(["requester"]);
    const res = await call();
    expect(res.status).toBe(403);
  });

  it("lets staff through the route guard", async () => {
    signIn(["viewer"]);
    expect(await staffRouteGuard()).toBeNull();
  });
});

describe("staff-only pages", () => {
  async function redirectTarget(fn: () => Promise<unknown>): Promise<string | null> {
    try {
      await fn();
      return null;
    } catch (error) {
      const digest = (error as { digest?: string }).digest ?? "";
      // NEXT_REDIRECT;<type>;<url>;<status>;
      return digest.startsWith("NEXT_REDIRECT") ? digest.split(";")[2] : `error:${String(error)}`;
    }
  }

  it("sends signed-out visitors to login with a callback", async () => {
    signIn(null);
    expect(await redirectTarget(() => requireStaffPage("/calendar"))).toBe("/login?callbackUrl=%2Fcalendar");
  });

  it("sends requesters to their portal", async () => {
    signIn(["requester"]);
    expect(await redirectTarget(() => requireStaffPage("/calendar"))).toBe("/my-requests");
    await expect(requireStaff()).rejects.toThrow("Forbidden");
  });

  it("lets staff in", async () => {
    signIn(["editor"]);
    const user = await requireStaffPage("/calendar");
    expect(user.roles).toEqual(["editor"]);
  });
});
