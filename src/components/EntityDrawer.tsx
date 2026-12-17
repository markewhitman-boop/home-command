import { Building2, Calendar, CheckCircle2, ExternalLink, FileText, Phone, X } from "lucide-react";
import type { CalendarEvent, Entity, IngestItem, TaskItem } from "../types/home";
import { formatDueBadge, formatMoney } from "../lib/format";
import { PriorityPill } from "./Meters";

export function EntityDrawer({
  entity,
  ingestItems,
  tasks,
  events,
  onClose,
}: {
  entity: Entity | null;
  ingestItems: IngestItem[];
  tasks: TaskItem[];
  events: CalendarEvent[];
  onClose: () => void;
}) {
  if (!entity) return null;

  const linkedScans = ingestItems
    .filter((i) => i.entity_id === entity.id)
    .sort((a, b) => b.received_at.localeCompare(a.received_at));

  const linkedTasks = tasks
    .filter((t) => t.entity_id === entity.id)
    .sort((a, b) => b.priority_score - a.priority_score);

  const linkedEvents = events
    .filter((e) => e.entity_id === entity.id)
    .sort((a, b) => b.start_at.localeCompare(a.start_at));

  // Simple spend trend across scanned bills for this entity
  const billedScans = linkedScans
    .filter((s) => typeof s.amount_cents === "number" && s.amount_cents > 0)
    .slice(0, 6)
    .reverse();
  const maxCents = billedScans.reduce((m, s) => Math.max(m, s.amount_cents ?? 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm">
      <div className="w-full max-w-lg bg-slate-900 border-l border-slate-800 h-full flex flex-col overflow-hidden shadow-2xl">
        <div className="p-4 border-b border-slate-800 flex items-start justify-between gap-3 pt-safe">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-sky-400 shrink-0" />
              <h2 className="text-lg font-bold text-slate-50 truncate">{entity.name}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-400">
              <span className="uppercase tracking-wider text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                {entity.entity_type.replace("_", " ")}
              </span>
              {entity.account_hint && (
                <span className="font-mono text-slate-300">Acct •••• {entity.account_hint}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white"
            aria-label="Close entity details"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5 pb-safe">
          {/* Quick Action Links */}
          <div className="flex flex-wrap gap-2">
            {entity.portal_url && (
              <a
                href={entity.portal_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500/20 text-sky-300 border border-sky-500/40 text-xs font-semibold hover:bg-sky-500/30"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Portal
              </a>
            )}
            {entity.phone && (
              <a
                href={`tel:${entity.phone.replace(/[^0-9+]/g, "")}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 text-xs font-semibold hover:bg-emerald-500/25"
              >
                <Phone className="w-3.5 h-3.5" />
                {entity.phone}
              </a>
            )}
          </div>

          {/* Amount Trend Mini Chart */}
          {billedScans.length > 0 && (
            <div className="cmd-card rounded-2xl p-3.5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Bill & Statement Trend
                </h3>
                <span className="text-xs font-semibold text-amber-300">
                  Latest: {formatMoney(billedScans[billedScans.length - 1].amount_cents)}
                </span>
              </div>
              <div className="grid grid-cols-6 gap-2 items-end h-24">
                {billedScans.map((s) => {
                  const pct = maxCents > 0 ? Math.max(18, Math.round(((s.amount_cents ?? 0) / maxCents) * 100)) : 20;
                  return (
                    <div key={s.id} className="flex flex-col items-center gap-1 h-full justify-end">
                      <span className="text-[10px] text-slate-300 font-medium tabular-nums">
                        {formatMoney(s.amount_cents)?.replace(".00", "")}
                      </span>
                      <div
                        className="w-full rounded-t-lg bg-gradient-to-t from-sky-600 to-teal-400"
                        style={{ height: `${pct}%` }}
                      />
                      <span className="text-[10px] text-slate-500">
                        {(s.due_date || s.received_at).slice(5, 10)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Linked Scans */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-sky-400" />
              Linked Mail & Docs ({linkedScans.length})
            </h3>
            {linkedScans.length === 0 ? (
              <p className="text-xs text-slate-500">No scanned documents linked yet.</p>
            ) : (
              <div className="space-y-2">
                {linkedScans.map((s) => (
                  <div key={s.id} className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium text-sm text-slate-100">{s.title}</div>
                      {s.amount_cents !== null && (
                        <span className="text-xs font-bold text-amber-300 shrink-0">
                          {formatMoney(s.amount_cents)}
                        </span>
                      )}
                    </div>
                    {s.summary && <p className="text-xs text-slate-400 mt-1 line-clamp-2">{s.summary}</p>}
                    <div className="flex items-center gap-2 mt-2">
                      <PriorityPill score={s.priority_score} band={s.urgency_band} />
                      <span className="text-[11px] text-slate-500">
                        {new Date(s.received_at).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Linked Tasks */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-teal-400" />
              Linked Tasks ({linkedTasks.length})
            </h3>
            {linkedTasks.length === 0 ? (
              <p className="text-xs text-slate-500">No tasks linked to this vendor.</p>
            ) : (
              <div className="space-y-2">
                {linkedTasks.map((t) => {
                  const due = formatDueBadge(t.due_at);
                  return (
                    <div key={t.id} className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className={`text-sm font-medium truncate ${t.status === "done" ? "line-through text-slate-500" : "text-slate-100"}`}>
                          {t.title}
                        </div>
                        <div className="text-[11px] text-slate-400">{due.label} · {t.status}</div>
                      </div>
                      <PriorityPill score={t.priority_score} band={t.urgency_band} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Linked Events */}
          {linkedEvents.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-amber-400" />
                Linked Calendar Items ({linkedEvents.length})
              </h3>
              <div className="space-y-2">
                {linkedEvents.map((ev) => (
                  <div key={ev.id} className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5 text-xs">
                    <div className="font-medium text-slate-100">{ev.title}</div>
                    <div className="text-slate-400 mt-0.5">
                      {new Date(ev.start_at).toLocaleString("en-US", {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
