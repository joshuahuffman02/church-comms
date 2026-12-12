import { staffRouteGuard } from "@/lib/authz";
import { buildVideoRunOfShow, exportSundayFromParam, loadVideoThisWeek, ymd } from "@/lib/exports";

// Reads live DB data per request — never statically cached.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  // Staff-only download; checked here as well as in the proxy.
  const denied = await staffRouteGuard();
  if (denied) return denied;

  const anchor = exportSundayFromParam(new URL(request.url).searchParams.get("sunday"), new Date());
  const { sunday, items } = await loadVideoThisWeek(anchor);
  const text = buildVideoRunOfShow(items, sunday);
  return new Response(text, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="announcement-video-run-of-show-${ymd(sunday)}.txt"`,
    },
  });
}
