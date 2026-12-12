import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { StatusPipeline } from "@/components/status-pipeline";
import { DeliverableList, type DeliverableRow } from "@/components/deliverable-list";
import { GuardrailList } from "@/components/guardrail-list";
import { getGuardrailsForRequest } from "@/lib/guardrails-service";
import { ApprovalActions } from "@/components/approval-actions";
import { EventActions } from "@/components/event-actions";
import { ReplanButton } from "@/components/replan-button";
import { TouchContentEditor } from "@/components/touch-content-editor";
import { EventUpdates, type EventUpdateRow, type ChannelLite } from "@/components/event-updates";
import { EventTasks, type EventTaskRow, type TemplateOption } from "@/components/event-tasks";
import { sortTasks } from "@/lib/playbooks";
import type { ChannelCopyMap } from "@/lib/updates";
import { OwnerAssign } from "@/components/owner-assign";
import { AssetAttach, type AssetRow } from "@/components/asset-attach";
import { PcoUnlinkButton } from "@/components/pco-unlink-button";
import { MinistryDots } from "@/components/ministry-dots";
import { ChannelPicker, type PickerPlacement } from "@/components/channel-picker";
import { FeatureVideoButton } from "@/components/feature-video-button";
import { comingSunday } from "@/lib/week";
import { atMidnight } from "@/lib/engine/dates";
import { getSessionUser, requireStaffPage } from "@/lib/authz";
import { effectiveOwnerId } from "@/lib/tasks";
import { isEditor } from "@/lib/roles";
import { classifyByTags, type TagRule } from "@/lib/tag-rules";
import { SuggestedPlaybook } from "@/components/suggested-playbook";
import { pcoStatusLabel, tierLabel, tierTitle } from "@/lib/labels";
import { scheduleLockKey } from "@/lib/schedule-locks";
import { loadAnnouncementVideoLineup } from "@/lib/announcement-video";
import {
  effectiveSchedulePresetsForRequest,
  schedulePresetDescription,
  schedulePresetLabel,
  STANDARD_MULTI_WEEK,
} from "@/lib/schedule-presets";
import Link from "next/link";
import { EventReadiness } from "@/components/event-readiness";
import { EventCopyStarters } from "@/components/event-copy-starters";
import { requestReadiness } from "@/lib/smart-workflow";

const APPROVAL_STATUS_META: Record<string, { label: string; cls: string }> = {
  pending: { label: "Pending", cls: "bg-amber-100 text-amber-700" },
  approved: { label: "Approved", cls: "bg-emerald-100 text-emerald-700" },
  rejected: { label: "Rejected", cls: "bg-rose-100 text-rose-700" },
};

const PRE_APPROVED = new Set(["submitted", "triaged", "needs_info"]);

const fmtDate = (d: Date | null | undefined) =>
  d
    ? d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : null;

const fmtShort = (d: Date) =>
  d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

const fmtActivityTime = (d: Date) =>
  d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export default async function RequestDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireStaffPage();
  const { id } = await params;
  const [request, activeUsers, activeChannels, activeTemplates, me, tagRuleRows, activityRows] = await Promise.all([
    db.request.findUnique({
      where: { id },
      include: {
        ministry: true,
        ministries: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] },
        owner: { select: { id: true, name: true } },
        series: { select: { id: true, title: true } },
        assets: true,
        deliverables: {
          include: { channel: true, touches: true, owner: { select: { id: true, name: true } } },
          orderBy: { productionDueAt: "asc" },
        },
        approvals: {
          include: { rule: true, approver: true },
          orderBy: { createdAt: "asc" },
        },
        updates: {
          orderBy: [{ scheduledFor: "asc" }, { sortOrder: "asc" }],
        },
        tasks: {
          orderBy: [{ dueAt: "asc" }, { sortOrder: "asc" }],
        },
        scheduleLocks: {
          select: { id: true, requestId: true, channelId: true, scheduledAt: true },
        },
      },
    }),
    db.user.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.channel.findMany({
      where: { active: true },
      orderBy: { sortOrder: "asc" },
      select: { id: true, key: true, name: true, color: true },
    }),
    db.eventTemplate.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    getSessionUser(),
    db.eventTagRule.findMany({
      select: {
        tag: true,
        ministryId: true,
        tierSuggestion: true,
        noPromo: true,
        missionTrip: true,
        suggestedTemplateId: true,
        schedulePreset: true,
      },
    }),
    db.activityLog.findMany({
      where: { entityType: "request", entityId: id },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: {
        id: true,
        action: true,
        summary: true,
        actorName: true,
        actorEmail: true,
        createdAt: true,
      },
    }),
  ]);

  if (!request) notFound();
  const canEdit = isEditor(me?.roles ?? []);

  const approvals = request.approvals;
  const hasPendingApproval = approvals.some((a) => a.status === "pending");
  const awaitingApproval = hasPendingApproval && PRE_APPROVED.has(request.status);

  // PCO tags arrive as a Json? column (a string[]); narrow defensively to strings.
  const pcoTags: string[] = Array.isArray(request.pcoTags)
    ? request.pcoTags.filter((t): t is string => typeof t === "string")
    : [];

  // Suggested-playbook hint: classify this event's tags against the live rules
  // and offer any playbook a matching tag-rule points at (generic replacement
  // for the old mission-trip-specific hint — any tag can suggest any playbook).
  // Resolve each suggested id to an active template name; skip inactive/missing.
  const tagRules: TagRule[] = tagRuleRows;
  const classification = classifyByTags(pcoTags, tagRules);
  const templatesById = new Map(activeTemplates.map((t) => [t.id, t.name]));
  const suggestedPlaybooks = classification
    .suggestedTemplateIds.map((tid) => ({ id: tid, name: templatesById.get(tid) }))
    .filter((p): p is { id: string; name: string } => p.name != null);
  const effectiveSchedule = effectiveSchedulePresetsForRequest(request, classification.schedulePresets);
  const primarySchedulePreset = effectiveSchedule.presets[0] ?? STANDARD_MULTI_WEEK;
  const promotionTimingLabel = schedulePresetLabel(primarySchedulePreset) ?? "Standard multi-week promotion";
  const promotionTimingDescription = schedulePresetDescription(primarySchedulePreset);
  const promotionTimingSource = effectiveSchedule.source === "event"
    ? "chosen for this event"
    : effectiveSchedule.source === "tag"
      ? "from its event tag"
      : effectiveSchedule.source === "automatic"
        ? "chosen automatically"
        : "automatic standard";

  const guardrails = await getGuardrailsForRequest(id);
  const lockIdByPlacement = new Map(
    request.scheduleLocks.map((lock) => [
      scheduleLockKey(lock.requestId, lock.channelId, lock.scheduledAt),
      lock.id,
    ]),
  );

  const rows: DeliverableRow[] = request.deliverables.map((d) => {
    const sortedTouches = [...d.touches].sort(
      (a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime()
    );
    const firstTouch = sortedTouches[0] ?? null;
    // Effective owner: the deliverable's own owner, else the request's owner.
    const ownerId = effectiveOwnerId(d, request);
    const ownerName = d.owner?.name ?? request.owner?.name ?? null;
    return {
      id: d.id,
      status: d.status,
      channelName: d.channel.name,
      channelColor: d.channel.color,
      channelType: d.channel.type,
      productionDueAt: d.productionDueAt,
      instanceDate: d.instanceDate,
      windowStart: d.windowStart,
      lockLeadDays: d.channel.lockLeadDays,
      skippedReason: d.skippedReason,
      touchCount: d.touches.length,
      firstTouchId: firstTouch?.id ?? null,
      firstTouchAt: firstTouch?.scheduledAt ?? null,
      firstTouchLockId: firstTouch
        ? lockIdByPlacement.get(scheduleLockKey(request.id, d.channelId, firstTouch.scheduledAt)) ?? null
        : null,
      assetLink: d.assetLink,
      effectiveOwnerId: ownerId,
      effectiveOwnerName: ownerName,
      explicitOwner: d.ownerId != null,
    };
  });

  const placements: PickerPlacement[] = request.deliverables
    .filter((d) => d.status !== "skipped")
    .map((d) => {
      const sortedTouches = [...d.touches].sort(
        (a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime(),
      );
      return {
        channelId: d.channelId,
        deliverableId: d.id,
        publishMs: sortedTouches[0]?.scheduledAt.getTime() ?? null,
      };
    });

  // Is this event already on THIS coming Sunday's announcement video?
  const comingSun = atMidnight(comingSunday(new Date()));
  const comingSundayLabel = comingSun.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const comingLineup = await loadAnnouncementVideoLineup(comingSun);
  const featuredThisSunday = comingLineup.entries.some((entry) => entry.requestId === request.id);

  const assetRows: AssetRow[] = request.assets.map((a) => ({
    id: a.id,
    url: a.url,
    label: a.filename,
    isFinal: a.isFinal,
  }));
  const plannedCopyChannels = Array.from(
    new Map(
      request.deliverables
        .filter((deliverable) => deliverable.status !== "skipped")
        .map((deliverable) => [
          deliverable.channel.key,
          {
            key: deliverable.channel.key,
            name: deliverable.channel.name,
            color: deliverable.channel.color,
          },
        ]),
    ).values(),
  );
  const readiness = requestReadiness({
    status: request.status,
    description: request.description,
    nextStepText: request.nextStepText,
    ownerId: request.ownerId,
    noPromo: request.noPromo,
    approvals: request.approvals.map((approval) => ({ status: approval.status })),
    pieces: request.deliverables.map((deliverable) => ({
      status: deliverable.status,
      ownerId: deliverable.ownerId ?? request.ownerId,
    })),
    guardrailCount: guardrails.filter((guardrail) => guardrail.severity !== "info").length,
    hasFinalAsset: request.assets.some((asset) => asset.isFinal),
  });

  // Promotion timeline: all touches across deliverables sorted by date. Each
  // row carries its per-week content so it can expand into an inline editor.
  const timeline = request.deliverables
    .flatMap((d) =>
      d.touches.map((t) => ({
        id: t.id,
        date: t.scheduledAt,
        channel: d.channel.name,
        purpose: t.purposeLabel ?? "",
        content: t.content,
        assetLink: t.assetLink,
        note: t.note,
      }))
    )
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  // Message-arc phases for the timeline. `channelCopy` is stored as opaque JSON;
  // narrow it to the typed per-channel map for the client component.
  const channelLite: ChannelLite[] = activeChannels;
  const updateRows: EventUpdateRow[] = request.updates.map((u) => ({
    id: u.id,
    scheduledFor: u.scheduledFor,
    title: u.title,
    kind: u.kind,
    body: u.body,
    channelCopy: (u.channelCopy as ChannelCopyMap | null) ?? null,
    status: u.status,
    sortOrder: u.sortOrder,
  }));

  // Admin checklist: sort by due date (nulls last), then sortOrder, with the
  // shared pure helper so the order matches the rest of the playbooks feature.
  const taskRows: EventTaskRow[] = sortTasks(request.tasks).map((t) => ({
    id: t.id,
    title: t.title,
    notes: t.notes,
    dueAt: t.dueAt,
    status: t.status,
    source: t.source,
    category: t.category,
    sortOrder: t.sortOrder,
  }));
  const templateOptions: TemplateOption[] = activeTemplates;

  const eventLine = [fmtDate(request.eventStart), fmtDate(request.eventEnd ?? null)]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(" – ");
  const registrationCloseLine = fmtDate(request.registrationClosesAt);

  return (
    <div className="max-w-4xl">
      {/* Header */}
      <div id="event-overview" className="card-float scroll-mt-4 p-6 mb-4">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          {request.ministries.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              {request.ministries.map((m) => (
                <MinistryDots key={m.id} ministries={[{ name: m.name, color: m.color }]} showNames />
              ))}
            </span>
          )}
          <span
            title={tierTitle(request.tier)}
            className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-muted"
          >
            {tierLabel(request.tier)}
          </span>
          {/* Advisory tag-suggested tier — only when it differs from the
              working tier (so a confirmed/edited tier doesn't show noise). */}
          {request.suggestedTier != null && request.suggestedTier !== request.tier && (
            <span
              className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-600"
              title="Suggested by the event's Planning Center tags — confirm at triage"
            >
              🏷️ suggests tier {request.suggestedTier}
            </span>
          )}
          {/* Room-Only routing: this event is kept out of the comms queue. */}
          {request.noPromo && (
            <span
              className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700"
              title="A “Room Only” tag marked this event as not for promotion"
            >
              🚫 No promo
            </span>
          )}
          {canEdit && (
            <div className="ml-auto flex items-center gap-2 flex-wrap">
              <Link
                href={`/requests/${request.id}/edit`}
                className="rounded-full border px-3 py-1 text-xs font-semibold text-muted hover:bg-sky-bg transition"
              >
                Edit
              </Link>
              <Link
                href={`/requests/${request.id}/attach`}
                className="rounded-full border px-3 py-1 text-xs font-semibold text-muted hover:bg-sky-bg transition"
              >
                + Add output
              </Link>
              <ReplanButton id={request.id} />
              <EventActions id={request.id} status={request.status} eventTitle={request.title} />
            </div>
          )}
        </div>
        <h1 className="text-2xl font-extrabold">{request.title}</h1>
        {request.series && (
          <Link
            href="/recurring"
            className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-sky-700 transition"
          >
            🔁 part of &ldquo;{request.series.title}&rdquo;
          </Link>
        )}
        {request.description && <p className="text-muted mt-1">{request.description}</p>}
        {request.requesterNotes && (
          <div className="mt-3 rounded-2xl border border-violet-100 bg-violet-50/70 px-4 py-3 text-sm">
            <p className="text-xs font-extrabold uppercase tracking-wide text-violet-700">
              Note from requester
            </p>
            <p className="mt-1 whitespace-pre-wrap leading-relaxed text-ink">
              {request.requesterNotes}
            </p>
          </div>
        )}
        <div className="mt-3 grid gap-1 text-sm text-muted sm:grid-cols-2">
          <div>📅 {eventLine || "—"}</div>
          {request.location && <div>📍 {request.location}</div>}
          {request.roomBooked === "yes" && (
            <div>🚪 Room booked in Planning Center</div>
          )}
          {(request.requesterName || request.requesterEmail) && (
            <div>
              🙋 {request.requesterName ?? "—"}
              {request.requesterEmail ? ` · ${request.requesterEmail}` : ""}
            </div>
          )}
          {request.nextStepText && <div>👉 {request.nextStepText}</div>}
          {request.nextStepUrl && (
            <div>
              🔗{" "}
              <a
                href={request.nextStepUrl}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-sky-700 underline"
              >
                Open next-step link
              </a>
            </div>
          )}
          {registrationCloseLine && <div>📝 Signups close {registrationCloseLine}</div>}
          {registrationCloseLine && (
            <div>📣 Ad schedule runs back from signup close</div>
          )}
        </div>

        <div className="mt-3 rounded-2xl border border-sky-100 bg-sky-bg/50 px-4 py-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink">Promotion timing: {promotionTimingLabel}</span>
            <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-muted">
              {promotionTimingSource}
            </span>
            {canEdit && (
              <Link href={`/requests/${request.id}/edit`} className="ml-auto font-semibold text-sky-700 hover:underline">
                Change timing →
              </Link>
            )}
          </div>
          {promotionTimingDescription && (
            <p className="mt-1 text-xs leading-relaxed text-muted">{promotionTimingDescription}</p>
          )}
        </div>

        {/* Overall owner coordinates the event; individual outputs can override below. */}
        <div id="event-owner" className="mt-3 flex scroll-mt-4 flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-slate-100 px-4 py-3 text-sm">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-ink">👤 Overall event owner</p>
            <p className="mt-0.5 text-xs text-muted">
              Coordinates the whole communication plan. Individual pieces below can be assigned to someone else.
            </p>
          </div>
          {canEdit && (
            <OwnerAssign
              requestId={request.id}
              ownerId={request.ownerId}
              users={activeUsers}
              eventTitle={request.title}
            />
          )}
          {!canEdit && <span className="font-semibold">{request.owner?.name ?? "No overall owner"}</span>}
        </div>

        {/* Planning Center link state (Model C). When linked to a PCO event we
            show the linked badge + approval + Church Center link + Unlink; when
            not, a subtle link to attach this request to a real PCO event. */}
        {request.pcoEventId ? (
          <details className="mt-3">
            {/* Summary keeps the one signal that matters at a glance (approval);
                the rest of the Planning Center detail tucks behind "details". */}
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 select-none">
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                🗓️ From Planning Center
              </span>
              {request.pcoApprovalStatus && (
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    request.pcoApprovalStatus === "A"
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-amber-100 text-amber-700"
                  }`}
                >
                  {request.pcoApprovalStatus === "A"
                    ? "✅ Approved in Planning Center"
                    : pcoStatusLabel(request.pcoApprovalStatus)}
                </span>
              )}
              <span className="text-xs font-semibold text-muted underline">details</span>
            </summary>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {/* Publish state in Church Center (read-only PCO signal). */}
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                  request.pcoVisibleInChurchCenter
                    ? "bg-sky-100 text-sky-700"
                    : "bg-slate-100 text-muted"
                }`}
              >
                {request.pcoVisibleInChurchCenter
                  ? "📣 Published in Church Center"
                  : "Not yet published"}
              </span>
              {request.pcoFeatured && (
                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700">
                  ⭐ Featured
                </span>
              )}
              {/* Room-request approval status (the pending-room triage signal). */}
              {request.pcoRoomStatus && (
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    request.pcoRoomStatus === "approved"
                      ? "bg-emerald-100 text-emerald-700"
                      : request.pcoRoomStatus === "pending"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-rose-100 text-rose-700"
                  }`}
                >
                  {request.pcoRoomStatus === "approved"
                    ? "🚪 Rooms: approved"
                    : request.pcoRoomStatus === "pending"
                      ? "🚪 Rooms: pending"
                      : "🚪 Rooms: rejected"}
                </span>
              )}
              {request.pcoChurchCenterUrl && (
                <a
                  href={request.pcoChurchCenterUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold underline text-sky-700"
                >
                  View on Church Center →
                </a>
              )}
              {canEdit && <PcoUnlinkButton requestId={request.id} />}
            </div>
          </details>
        ) : canEdit ? (
          <div className="mt-3">
            <Link
              href={`/requests/${request.id}/link-pco`}
              className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-sky-700 transition"
            >
              🔗 Link to a Planning Center event
            </Link>
          </div>
        ) : null}

        {/* PCO tags (category/ministry/campus labels) as small chips. */}
        {pcoTags.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {pcoTags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700"
              >
                🏷️ {tag}
              </span>
            ))}
          </div>
        )}

        {/* Suggested-playbook hint — a tag rule points at a playbook; offer to
            apply it (one affordance per suggested playbook). Generic: works for
            Mission Trip, Sermon Series, or any tag→playbook mapping. */}
        {canEdit && suggestedPlaybooks.map((p) => (
          <SuggestedPlaybook
            key={p.id}
            requestId={request.id}
            templateId={p.id}
            templateName={p.name}
          />
        ))}

        {/* PCO owner contact — who owns the event in Planning Center. */}
        {(request.pcoOwnerName || request.pcoOwnerEmail) && (
          <div className="mt-2 text-xs text-muted">
            <span className="font-semibold">PCO owner:</span>{" "}
            {request.pcoOwnerName ?? "—"}
            {request.pcoOwnerEmail ? (
              <>
                {" · "}
                <a
                  href={`mailto:${request.pcoOwnerEmail}`}
                  className="underline hover:text-sky-700"
                >
                  {request.pcoOwnerEmail}
                </a>
              </>
            ) : null}
          </div>
        )}
      </div>

      <EventReadiness readiness={readiness} />

      {/* Awaiting approval: pending approvals while still pre-approved */}
      {awaitingApproval && (
        <div className="card-float p-4 mb-4 bg-amber-50 border border-amber-200 flex items-center gap-3">
          <span className="text-xl">⏳</span>
          <div className="text-sm text-amber-800">
            <b>Awaiting approval.</b> This request can&apos;t move to Approved
            until the pending approval{approvals.filter((a) => a.status === "pending").length > 1 ? "s are" : " is"} signed off below.
          </div>
        </div>
      )}

      {/* Heads-up: guardrails involving this request */}
      {guardrails.length > 0 && (
        <div id="heads-up" className="card-float mb-4 scroll-mt-4 bg-amber-50/40 p-5">
          <h2 className="font-bold mb-3">⚠️ Heads-up</h2>
          <GuardrailList guardrails={guardrails} />
        </div>
      )}

      {/* Status pipeline + actions */}
      <section id="status" className="scroll-mt-4">
        <StatusPipeline id={request.id} status={request.status} eventTitle={request.title} canEdit={canEdit} />
      </section>

      {/* Approvals */}
      {approvals.length > 0 && (
        <div id="approvals" className="card-float mb-4 scroll-mt-4 p-5">
          <h2 className="font-bold mb-3">Approvals</h2>
          <div className="grid gap-2">
            {approvals.map((a) => {
              const meta =
                APPROVAL_STATUS_META[a.status] ?? {
                  label: a.status,
                  cls: "bg-slate-100 text-muted",
                };
              return (
                <div
                  key={a.id}
                  className="flex items-center gap-3 py-2 border-t border-slate-100 text-sm first:border-t-0 flex-wrap"
                >
                  <span className="font-semibold">
                    {a.rule?.name ?? "Approval"}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${meta.cls}`}
                  >
                    {meta.label}
                  </span>
                  {a.approver && (
                    <span className="text-muted text-xs">
                      {a.status === "pending" ? "→" : "·"} {a.approver.name}
                    </span>
                  )}
                  {a.note && (
                    <span className="text-muted text-xs italic">“{a.note}”</span>
                  )}
                  {canEdit && a.status === "pending" && (
                    <div className="ml-auto">
                      <ApprovalActions approvalId={a.id} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Message Arc / Updates: the dated timeline of message phases */}
      <section id="message-plan" className="scroll-mt-4">
        <EventUpdates requestId={request.id} updates={updateRows} channels={channelLite} canEdit={canEdit} />
      </section>

      <EventCopyStarters
        title={request.title}
        description={request.description}
        nextStep={request.nextStepText}
        channels={plannedCopyChannels}
      />

      {/* Admin Checklist: dated admin tasks from playbooks + manual tasks */}
      <EventTasks requestId={request.id} tasks={taskRows} templates={templateOptions} canEdit={canEdit} />

      {/* Channel picker — where this event's promo is going */}
      <div id="channels" className="scroll-mt-4">
        <ChannelPicker channels={activeChannels} placements={placements} requestId={request.id} canEdit={canEdit} />
      </div>
      {canEdit && (
        <div className="-mt-2 mb-4 pl-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <FeatureVideoButton
              requestId={request.id}
              sundayLabel={comingSundayLabel}
              alreadyFeatured={featuredThisSunday}
            />
            <Link href="/this-week" className="text-sm font-semibold text-sky-700 hover:underline">
              Manage this Sunday&apos;s video ({comingSundayLabel}) →
            </Link>
          </div>
          <p className="mt-1 text-xs text-muted">
            This Sunday&apos;s Top&nbsp;3 video lineup is set here — not by the &ldquo;Announcement
            Video&rdquo; chip above (that just books a slide for this event).
          </p>
        </div>
      )}

      {/* Deliverables */}
      <div id="pieces" className="scroll-mt-4">
        <DeliverableList
          rows={rows}
          users={activeUsers}
          currentUserId={me?.id ?? ""}
          eventTitle={request.title}
          canEdit={canEdit}
        />
      </div>

      {/* Assets / finished art */}
      <div id="assets" className="scroll-mt-4">
        <AssetAttach requestId={request.id} assets={assetRows} canEdit={canEdit} />
      </div>

      {/* Promotion timeline */}
      <div id="timeline" className="card-float mb-4 scroll-mt-4 p-5">
        <h2 className="font-bold mb-3">Promotion timeline</h2>
        {timeline.length === 0 ? (
          <p className="text-muted text-sm">Nothing scheduled to post yet.</p>
        ) : (
          <div className="grid gap-1">
            {timeline.map((t) => (
              <div
                key={t.id}
                className="py-1.5 border-t border-slate-100 text-sm first:border-t-0"
              >
                <div className="flex items-center gap-3">
                  <span className="w-32 shrink-0 text-muted">{fmtShort(t.date)}</span>
                  <span className="font-semibold">{t.channel}</span>
                  {t.purpose && <span className="text-muted">· {t.purpose}</span>}
                </div>
                <div className="pl-32">
                  <TouchContentEditor
                    id={t.id}
                    scheduledAt={t.date}
                    channelName={t.channel}
                    content={t.content}
                    assetLink={t.assetLink}
                    note={t.note}
                    collapsible
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Durable history */}
      <div id="history" className="card-float mb-4 scroll-mt-4 p-5">
        <h2 className="font-bold mb-3">History</h2>
        {activityRows.length === 0 ? (
          <p className="text-muted text-sm">No logged changes yet.</p>
        ) : (
          <div className="grid gap-2">
            {activityRows.map((activity) => (
              <div
                key={activity.id}
                className="flex items-start gap-3 border-t border-slate-100 py-2 text-sm first:border-t-0"
              >
                <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-skyblue" />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-ink">
                    {activity.summary ?? activity.action.replace(/_/g, " ")}
                  </div>
                  <div className="text-xs text-muted">
                    {fmtActivityTime(activity.createdAt)}
                    {" · "}
                    {activity.actorName ?? activity.actorEmail ?? "System"}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
