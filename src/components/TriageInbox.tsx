import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Building2,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ExternalLink,
  Eye,
  Loader2,
  Phone,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  CalendarSource,
  Entity,
  HouseholdMember,
  IngestItem,
  SuggestedAction,
} from "../types/home";
import { formatDueBadge, formatMoney } from "../lib/format";
import { invokeHomeFunction, supabase } from "../lib/supabase";
import { PriorityPill } from "./Meters";

export function TriageInbox({
  items,
  members,
  entities,
  calendarSources,
  onOpenScanner,
  onOpenEntity,
  onRefresh,
}: {
  items: IngestItem[];
  members: HouseholdMember[];
  entities: Entity[];
  calendarSources: CalendarSource[];
  onOpenScanner: () => void;
  onOpenEntity: (entity: Entity) => void;
  onRefresh: () => Promise<void>;
}) {
  const [statusTab, setStatusTab] = useState<"needs_review" | "processing" | "confirmed" | "junk" | "archived">(
    "needs_review",
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [selectedActions, setSelectedActions] = useState<Record<string, boolean[]>>({});
  const [memberOverrides, setMemberOverrides] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);
  const defaultWriteCalendar = useMemo(
    () =>
      calendarSources.find((s) => s.is_default_write && s.is_enabled) ||
      calendarSources.find((s) => s.sync_direction === "two_way" && s.is_enabled) ||
      calendarSources.find((s) => s.is_enabled) ||
      null,
    [calendarSources],
  );

  // Initialize suggested action checkboxes (default all checked)
  useEffect(() => {
    setSelectedActions((prev) => {
      const next = { ...prev };
      for (const item of items) {
        if (!next[item.id]) {
          const actions = Array.isArray(item.suggested_actions) ? item.suggested_actions : [];
          next[item.id] = actions.map((a) => a.accepted !== false);
        }
      }
      return next;
    });
  }, [items]);

  const counts = useMemo(() => {
    return {
      needs_review: items.filter((i) => i.status === "needs_review").length,
      processing: items.filter((i) => i.status === "processing" || i.status === "failed").length,
      confirmed: items.filter((i) => i.status === "confirmed").length,
      junk: items.filter((i) => i.status === "junk").length,
      archived: items.filter((i) => i.status === "archived").length,
    };
  }, [items]);

  const visibleItems = useMemo(() => {
    return items
      .filter((i) => {
        if (statusTab === "processing") return i.status === "processing" || i.status === "failed";
        return i.status === statusTab;
      })
      .sort((a, b) => b.priority_score - a.priority_score || b.created_at.localeCompare(a.created_at));
  }, [items, statusTab]);

  async function openScanImages(paths: string[]) {
    if (!paths || paths.length === 0) return;
    const signed: string[] = [];
    for (const p of paths) {
      const { data } = await supabase.storage.from("home-mgt-mail").createSignedUrl(p, 300);
      if (data?.signedUrl) signed.push(data.signedUrl);
    }
    if (signed.length > 0) setPreviewUrls(signed);
  }

  async function retryAi(item: IngestItem) {
    setBusyId(item.id);
    setErrorMsg(null);
    try {
      await supabase
        .from("ingest_items")
        .update({ status: "processing", error_message: null })
        .eq("id", item.id);
      await invokeHomeFunction("home-mgt-scan-mail", { ingest_item_id: item.id });
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Retry failed");
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function updateStatus(item: IngestItem, status: "archived" | "junk" | "needs_review") {
    setBusyId(item.id);
    try {
      await supabase.from("ingest_items").update({ status }).eq("id", item.id);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function confirmAndRoute(item: IngestItem) {
    setBusyId(item.id);
    setErrorMsg(null);
    try {
      const actions: SuggestedAction[] = Array.isArray(item.suggested_actions) ? item.suggested_actions : [];
      const checks = selectedActions[item.id] ?? actions.map(() => true);
      const chosenMemberId =
        memberOverrides[item.id] !== undefined
          ? memberOverrides[item.id] || null
          : item.assigned_member_id;

      const primaryUrl =
        item.action_links?.find((l) => l.type === "portal" || l.url.startsWith("http"))?.url ?? null;

      let createdAnyTask = false;
      for (let i = 0; i < actions.length; i++) {
        if (!checks[i]) continue;
        const act = actions[i];
        const dueDate = act.due_date || item.due_date;

        if (act.type === "calendar_event" && defaultWriteCalendar && dueDate) {
          const isTimed = Boolean(act.start_time && /^\d{2}:\d{2}/.test(act.start_time));
          const startIso = isTimed
            ? new Date(`${dueDate}T${act.start_time}:00`).toISOString()
            : `${dueDate}T00:00:00.000Z`;
          const endIso = isTimed
            ? new Date(new Date(startIso).getTime() + 60 * 60 * 1000).toISOString()
            : `${dueDate}T23:59:00.000Z`;

          await invokeHomeFunction("home-mgt-calendar-sync", {
            action: "push_event",
            calendar_source_id: defaultWriteCalendar.id,
            title: act.title || item.title,
            description: act.notes || item.summary || null,
            start_at: startIso,
            end_at: endIso,
            all_day: !isTimed,
            event_type: act.event_type || "appointment",
            assigned_member_id: chosenMemberId,
            entity_id: item.entity_id,
            source_ingest_id: item.id,
          });
        } else {
          const score = act.priority_score ?? item.priority_score;
          const urgency: "critical" | "high" | "normal" | "low" =
            score >= 85 ? "critical" : score >= 65 ? "high" : score >= 35 ? "normal" : "low";
          await supabase.from("tasks").insert({
            user_id: item.user_id,
            title: act.title || item.title,
            description: act.notes || item.summary,
            status: "todo",
            category: item.category,
            priority_score: score,
            urgency_band: urgency,
            due_at: dueDate ? new Date(`${dueDate}T17:00:00`).toISOString() : null,
            assigned_member_id: chosenMemberId,
            entity_id: item.entity_id,
            source_ingest_id: item.id,
            amount_cents: item.amount_cents,
            action_url: primaryUrl,
          });
          createdAnyTask = true;
        }
      }

      // If no suggested actions existed but item isn't FYI/junk, optionally create a task when amount/due exists
      if (!createdAnyTask && actions.length === 0 && (item.due_date || item.amount_cents)) {
        const urgency: "critical" | "high" | "normal" | "low" =
          item.urgency_band === "fyi" ? "low" : item.urgency_band;
        await supabase.from("tasks").insert({
          user_id: item.user_id,
          title: item.title,
          description: item.summary,
          status: "todo",
          category: item.category,
          priority_score: item.priority_score,
          urgency_band: urgency,
          due_at: item.due_date ? new Date(`${item.due_date}T17:00:00`).toISOString() : null,
          assigned_member_id: chosenMemberId,
          entity_id: item.entity_id,
          source_ingest_id: item.id,
          amount_cents: item.amount_cents,
          action_url: primaryUrl,
        });
      }

      await supabase
        .from("ingest_items")
        .update({
          status: "confirmed",
          assigned_member_id: chosenMemberId,
          suggested_actions: actions.map((a, idx) => ({ ...a, accepted: Boolean(checks[idx]) })),
        })
        .eq("id", item.id);

      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to confirm item");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-50">Ingestion & Triage Inbox</h1>
          <p className="text-xs text-slate-400">
            Review AI-extracted mail (and soon email), confirm actions, and route to tasks & calendars.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenScanner}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs shadow"
        >
          <Camera className="w-4 h-4" />
          Scan Mail Stack
        </button>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {(
          [
            ["needs_review", "Needs Review", counts.needs_review],
            ["processing", "Processing / Failed", counts.processing],
            ["confirmed", "Confirmed", counts.confirmed],
            ["junk", "Junk / Promo", counts.junk],
            ["archived", "Archived", counts.archived],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatusTab(key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border whitespace-nowrap transition flex items-center gap-1.5 ${
              statusTab === key
                ? "bg-sky-500/20 border-sky-400 text-sky-200"
                : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200"
            }`}
          >
            {label}
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                statusTab === key ? "bg-sky-400 text-slate-950" : "bg-slate-800 text-slate-300"
              }`}
            >
              {count}
            </span>
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-4 py-3 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* List */}
      {visibleItems.length === 0 ? (
        <div className="cmd-card rounded-2xl py-12 px-4 text-center space-y-2">
          <CheckCircle2 className="w-9 h-9 text-emerald-400/70 mx-auto" />
          <div className="text-sm font-semibold text-slate-200">Nothing in {statusTab.replace("_", " ")}</div>
          <p className="text-xs text-slate-500">
            Tap Scan Mail Stack to photograph bills, letters, appointment cards, or Rx receipts.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {visibleItems.map((item) => {
            const entity = item.entity_id ? entityMap.get(item.entity_id) : null;
            const due = formatDueBadge(item.due_date);
            const money = formatMoney(item.amount_cents);
            const actions: SuggestedAction[] = Array.isArray(item.suggested_actions)
              ? item.suggested_actions
              : [];
            const checks = selectedActions[item.id] ?? actions.map(() => true);
            const currentMemberId =
              memberOverrides[item.id] !== undefined
                ? memberOverrides[item.id]
                : item.assigned_member_id ?? "";

            return (
              <div key={item.id} className="cmd-card rounded-2xl p-4 space-y-3">
                {/* Top Row */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PriorityPill score={item.priority_score} band={item.urgency_band} />
                      <span className="px-2 py-0.5 rounded-full text-[10px] capitalize bg-slate-800 text-slate-300 border border-slate-700">
                        {item.category}
                      </span>
                      {due.tone !== "none" && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            due.tone === "overdue"
                              ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
                              : "bg-amber-500/15 text-amber-300 border-amber-500/40"
                          }`}
                        >
                          {due.label}
                        </span>
                      )}
                      {item.status === "processing" && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-sky-300">
                          <Loader2 className="w-3 h-3 animate-spin" /> AI Reading...
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-50 leading-snug">{item.title}</h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      {entity ? (
                        <button
                          type="button"
                          onClick={() => onOpenEntity(entity)}
                          className="inline-flex items-center gap-1 text-sky-300 hover:underline font-medium"
                        >
                          <Building2 className="w-3.5 h-3.5" />
                          {entity.name}
                          {entity.account_hint ? ` (•••• ${entity.account_hint})` : ""}
                        </button>
                      ) : (
                        item.sender_raw && <span>From: {item.sender_raw}</span>
                      )}
                      <span>· {item.file_paths?.length || 0} page(s)</span>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    {money && (
                      <span className="px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/40 text-sm font-bold text-amber-300 tabular-nums">
                        {money}
                      </span>
                    )}
                    {item.file_paths?.length > 0 && (
                      <button
                        type="button"
                        onClick={() => openScanImages(item.file_paths)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-200 border border-slate-700"
                      >
                        <Eye className="w-3.5 h-3.5 text-sky-400" />
                        View Scan
                      </button>
                    )}
                  </div>
                </div>

                {/* Error block if failed */}
                {item.status === "failed" && item.error_message && (
                  <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">
                    {item.error_message}
                  </div>
                )}

                {/* AI Summary & Key Facts */}
                {item.summary && (
                  <p className="text-xs text-slate-300 leading-relaxed bg-slate-950/60 rounded-xl p-3 border border-slate-800/80">
                    {item.summary}
                  </p>
                )}

                {Array.isArray(item.key_facts) && item.key_facts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {item.key_facts.map((fact, idx) => (
                      <span
                        key={idx}
                        className="px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700/80 text-[11px] text-slate-200"
                      >
                        {fact}
                      </span>
                    ))}
                  </div>
                )}

                {/* Extracted Action Links */}
                {Array.isArray(item.action_links) && item.action_links.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {item.action_links.map((lnk, idx) => (
                      <a
                        key={idx}
                        href={lnk.url}
                        target={lnk.url.startsWith("http") ? "_blank" : undefined}
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-500/15 border border-teal-500/35 text-xs font-semibold text-teal-200 hover:bg-teal-500/25"
                      >
                        {lnk.type === "phone" || lnk.url.startsWith("tel:") ? (
                          <Phone className="w-3.5 h-3.5" />
                        ) : (
                          <ExternalLink className="w-3.5 h-3.5" />
                        )}
                        {lnk.label}
                      </a>
                    ))}
                  </div>
                )}

                {/* Suggested Actions & Assignment (for Needs Review) */}
                {item.status === "needs_review" && (
                  <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5" />
                        Suggested Routing
                      </span>
                      {members.length > 0 && (
                        <select
                          value={currentMemberId}
                          onChange={(e) =>
                            setMemberOverrides((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200"
                        >
                          <option value="">Assign: Unassigned</option>
                          {members.map((m) => (
                            <option key={m.id} value={m.id}>
                              Assign: {m.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    {actions.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        No follow-up action detected. Confirm to mark reviewed, or archive.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {actions.map((act, idx) => (
                          <label
                            key={idx}
                            className="flex items-start gap-2.5 p-2 rounded-lg bg-slate-900/90 border border-slate-800 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(checks[idx])}
                              onChange={(e) => {
                                setSelectedActions((prev) => {
                                  const arr = [...(prev[item.id] ?? actions.map(() => true))];
                                  arr[idx] = e.target.checked;
                                  return { ...prev, [item.id]: arr };
                                });
                              }}
                              className="mt-0.5 rounded accent-sky-400 w-4 h-4"
                            />
                            <div className="min-w-0 flex-1 text-xs">
                              <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                                {act.type === "calendar_event" ? (
                                  <Calendar className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                                ) : (
                                  <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                )}
                                <span>{act.title}</span>
                              </div>
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                {act.type === "calendar_event"
                                  ? `Push to ${defaultWriteCalendar?.display_name || "Calendar"}`
                                  : "Create Priority Task"}
                                {act.due_date ? ` · ${act.due_date}` : ""}
                                {act.start_time ? ` at ${act.start_time}` : ""}
                              </div>
                            </div>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex gap-1.5">
                    {(item.status === "failed" || item.status === "processing") && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => retryAi(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/20 border border-sky-400/40 text-xs font-semibold text-sky-200"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${busyId === item.id ? "animate-spin" : ""}`} />
                        Retry AI Read
                      </button>
                    )}
                    {item.status !== "archived" && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => updateStatus(item, "archived")}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        Archive
                      </button>
                    )}
                    {item.status !== "junk" && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => updateStatus(item, "junk")}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-800 hover:bg-rose-950/60 text-xs text-slate-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Junk
                      </button>
                    )}
                  </div>

                  {item.status === "needs_review" && (
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => confirmAndRoute(item)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs transition disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {busyId === item.id ? "Routing..." : "Confirm & Route"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Fullscreen Scan Image Lightbox */}
      {previewUrls.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-md flex flex-col p-4"
          onClick={() => setPreviewUrls([])}
        >
          <div className="flex justify-between items-center pb-3 pt-safe">
            <span className="text-xs font-semibold text-slate-300">
              Scanned Mail ({previewUrls.length} page{previewUrls.length > 1 ? "s" : ""})
            </span>
            <button
              type="button"
              onClick={() => setPreviewUrls([])}
              className="p-2 rounded-xl bg-slate-800 text-slate-200"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div
            className="flex-1 overflow-y-auto space-y-4 flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            {previewUrls.map((url, idx) => (
              <img
                key={idx}
                src={url}
                alt={`Scanned page ${idx + 1}`}
                className="max-w-full sm:max-w-2xl rounded-2xl border border-slate-700 shadow-2xl"
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
