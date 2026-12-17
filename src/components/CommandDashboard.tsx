import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpDown,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Circle,
  ExternalLink,
  Plus,
  Search,
  Sparkles,
} from "lucide-react";
import type {
  CalendarEvent,
  CalendarSource,
  Entity,
  HouseholdMember,
  IngestItem,
  ProviderStatus,
  TabKey,
  TaskItem,
} from "../types/home";
import { CATEGORIES, formatDueBadge, formatEventTime, formatMoney } from "../lib/format";
import { FuelGaugeBar, MemberBadge, PriorityPill, StatusRing } from "./Meters";

export function CommandDashboard({
  members,
  entities,
  ingestItems,
  tasks,
  calendarSources,
  calendarEvents,
  providerStatus,
  schemaError,
  onNavigate,
  onOpenScanner,
  onOpenEntity,
  onToggleTaskDone,
  onQuickAddTask,
}: {
  members: HouseholdMember[];
  entities: Entity[];
  ingestItems: IngestItem[];
  tasks: TaskItem[];
  calendarSources: CalendarSource[];
  calendarEvents: CalendarEvent[];
  providerStatus: ProviderStatus | null;
  schemaError: string | null;
  onNavigate: (tab: TabKey) => void;
  onOpenScanner: () => void;
  onOpenEntity: (entity: Entity) => void;
  onToggleTaskDone: (task: TaskItem) => void;
  onQuickAddTask: (payload: {
    title: string;
    assigned_member_id: string | null;
    category: string;
    due_at: string | null;
    urgency_band: "critical" | "high" | "normal" | "low";
  }) => Promise<void>;
}) {
  const [filterMember, setFilterMember] = useState<string>("all");
  const [filterUrgency, setFilterUrgency] = useState<"all" | "urgent" | "overdue" | "money">("all");
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"priority" | "due" | "amount" | "newest">("priority");
  const [search, setSearch] = useState("");

  // Quick Add Task inline form
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [qaTitle, setQaTitle] = useState("");
  const [qaMember, setQaMember] = useState("");
  const [qaCategory, setQaCategory] = useState("general");
  const [qaDue, setQaDue] = useState("");
  const [qaUrgency, setQaUrgency] = useState<"critical" | "high" | "normal" | "low">("normal");
  const [qaBusy, setQaBusy] = useState(false);

  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);
  const sourceMap = useMemo(() => new Map(calendarSources.map((s) => [s.id, s])), [calendarSources]);

  // Metrics
  const openTasks = useMemo(() => tasks.filter((t) => t.status !== "done" && t.status !== "archived"), [tasks]);
  const doneToday = useMemo(() => {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    return tasks.filter((t) => t.status === "done" && t.completed_at?.startsWith(todayPrefix)).length;
  }, [tasks]);
  const criticalOrHighCount = useMemo(
    () => openTasks.filter((t) => t.urgency_band === "critical" || t.urgency_band === "high").length,
    [openTasks],
  );
  const needsReviewCount = useMemo(
    () => ingestItems.filter((i) => i.status === "needs_review").length,
    [ingestItems],
  );
  const processingCount = useMemo(
    () => ingestItems.filter((i) => i.status === "processing").length,
    [ingestItems],
  );

  // Next 48h events
  const upcoming48h = useMemo(() => {
    const now = Date.now();
    const horizon = now + 48 * 3600 * 1000;
    return calendarEvents
      .filter((e) => new Date(e.end_at).getTime() >= now && new Date(e.start_at).getTime() <= horizon)
      .sort((a, b) => a.start_at.localeCompare(b.start_at));
  }, [calendarEvents]);

  // Per-member workload
  const workloadStats = useMemo(() => {
    const maxCount = Math.max(
      1,
      ...members.map((m) => openTasks.filter((t) => t.assigned_member_id === m.id).length),
      openTasks.filter((t) => !t.assigned_member_id).length,
    );
    return { maxCount };
  }, [members, openTasks]);

  // Filtered & sorted Priority Queue
  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return openTasks
      .filter((t) => {
        if (filterMember === "unassigned" && t.assigned_member_id !== null) return false;
        if (filterMember !== "all" && filterMember !== "unassigned" && t.assigned_member_id !== filterMember)
          return false;
        if (filterCategory !== "all" && t.category !== filterCategory) return false;
        if (filterUrgency === "urgent" && t.urgency_band !== "critical" && t.urgency_band !== "high") return false;
        if (filterUrgency === "overdue") {
          const d = formatDueBadge(t.due_at);
          if (d.tone !== "overdue" && d.tone !== "today") return false;
        }
        if (filterUrgency === "money" && !t.amount_cents) return false;
        if (q) {
          const ent = t.entity_id ? entityMap.get(t.entity_id)?.name.toLowerCase() ?? "" : "";
          const hay = `${t.title} ${t.description ?? ""} ${t.category} ${ent}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "due") {
          const da = a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER;
          const db = b.due_at ? new Date(b.due_at).getTime() : Number.MAX_SAFE_INTEGER;
          return da - db;
        }
        if (sortBy === "amount") return (b.amount_cents ?? 0) - (a.amount_cents ?? 0);
        if (sortBy === "newest") return b.created_at.localeCompare(a.created_at);
        return b.priority_score - a.priority_score;
      });
  }, [openTasks, filterMember, filterCategory, filterUrgency, sortBy, search, entityMap]);

  const totalDueCents = useMemo(
    () => openTasks.reduce((sum, t) => sum + (t.amount_cents ?? 0), 0),
    [openTasks],
  );

  async function handleQuickAdd() {
    if (!qaTitle.trim()) return;
    setQaBusy(true);
    try {
      await onQuickAddTask({
        title: qaTitle.trim(),
        assigned_member_id: qaMember || null,
        category: qaCategory,
        due_at: qaDue ? new Date(`${qaDue}T17:00:00`).toISOString() : null,
        urgency_band: qaUrgency,
      });
      setQaTitle("");
      setQaDue("");
      setShowQuickAdd(false);
    } finally {
      setQaBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Schema / Setup Alert Banner */}
      {schemaError && (
        <div className="rounded-2xl bg-rose-500/15 border border-rose-500/40 p-4 text-xs text-rose-100 space-y-1.5">
          <div className="font-bold flex items-center gap-1.5 text-rose-300">
            <AlertTriangle className="w-4 h-4" />
            Supabase Schema Exposure Needed
          </div>
          <p className="text-rose-200/90 leading-relaxed">{schemaError}</p>
          <p className="text-rose-200/80">
            In Supabase Dashboard → <strong>Project Settings → Data API → Exposed schemas</strong>, append{" "}
            <code className="px-1.5 py-0.5 rounded bg-rose-950 text-rose-200">home_mgt</code> and Save.
          </p>
        </div>
      )}

      {!schemaError && providerStatus && !providerStatus.gemini_configured && (
        <button
          type="button"
          onClick={() => onNavigate("hub")}
          className="w-full text-left rounded-2xl bg-amber-500/12 border border-amber-500/35 px-4 py-3 flex items-center justify-between gap-3 hover:bg-amber-500/20 transition"
        >
          <div className="flex items-center gap-2.5 text-xs text-amber-200">
            <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Add <code className="text-amber-100">GEMINI_API_KEY</code> (and optional Apple/Google secrets) in Supabase Secrets to activate AI Mail OCR & live calendar sync.
            </span>
          </div>
          <span className="text-[11px] font-bold text-amber-300 shrink-0">Setup →</span>
        </button>
      )}

      {/* Top Visual Telemetry Rings */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatusRing
          value={criticalOrHighCount}
          max={Math.max(openTasks.length, 5)}
          label="Urgent Queue"
          sublabel={`${openTasks.length} open · ${doneToday} done today`}
          color={criticalOrHighCount > 0 ? "#f43f5e" : "#34d399"}
          onClick={() => setFilterUrgency((prev) => (prev === "urgent" ? "all" : "urgent"))}
        />
        <StatusRing
          value={needsReviewCount}
          max={Math.max(needsReviewCount + 3, 5)}
          label="Mail Triage"
          sublabel={processingCount > 0 ? `${processingCount} AI scanning...` : "Tap to review"}
          color={needsReviewCount > 0 ? "#f59e0b" : "#38bdf8"}
          onClick={() => onNavigate("triage")}
        />
        <StatusRing
          value={upcoming48h.length}
          max={Math.max(upcoming48h.length, 6)}
          label="Next 48 Hours"
          sublabel={`${calendarSources.filter((s) => s.is_enabled).length} calendars active`}
          color="#2dd4bf"
          onClick={() => onNavigate("calendar")}
        />
        <StatusRing
          value={totalDueCents > 0 ? Math.round(totalDueCents / 100) : 0}
          max={Math.max(Math.round(totalDueCents / 100), 500)}
          displayText={totalDueCents > 0 ? `$${Math.round(totalDueCents / 100)}` : "$0"}
          label="Open Bills / Due"
          sublabel="From scanned mail & tasks"
          color="#a78bfa"
          onClick={() => setFilterUrgency((prev) => (prev === "money" ? "all" : "money"))}
        />
      </div>

      {/* Main 2-column grid on desktop: Left = Priority Queue, Right = Schedule & Workload Gauges */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Right sidebar moved above on mobile? Keep Schedule + Workload compact */}
        <div className="space-y-4 lg:order-2">
          {/* Quick Scan Hero Action (desktop convenience; iPhone has bottom center button too) */}
          <button
            type="button"
            onClick={onOpenScanner}
            className="w-full cmd-card rounded-2xl p-4 flex items-center justify-between gap-3 border-sky-500/40 hover:border-sky-400 transition group"
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center group-hover:scale-105 transition">
                <Camera className="w-5 h-5 text-sky-400" />
              </div>
              <div className="text-left">
                <div className="text-sm font-bold text-slate-50">Scan Physical Mail</div>
                <div className="text-xs text-slate-400">Snap stack → AI reads & prioritizes</div>
              </div>
            </div>
            <span className="px-3 py-1.5 rounded-xl bg-sky-400 text-slate-950 font-bold text-xs">
              Scan
            </span>
          </button>

          {/* Next 48h Schedule Strip */}
          <div className="cmd-card rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-teal-400" />
                Upcoming 48h Schedule
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("calendar")}
                className="text-xs font-semibold text-sky-400 hover:text-sky-300"
              >
                Full Calendar →
              </button>
            </div>
            {upcoming48h.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No events in the next 48 hours. Connect Apple, Google, or Work `.ics` calendars in Hub → Settings.
              </p>
            ) : (
              <div className="space-y-2">
                {upcoming48h.slice(0, 5).map((ev) => {
                  const src = sourceMap.get(ev.calendar_source_id);
                  const isWork = ev.event_type === "work_busy" || src?.is_work_boundary;
                  return (
                    <div
                      key={ev.id}
                      className={`rounded-xl px-3 py-2.5 border border-slate-800 bg-slate-950/70 flex items-start gap-2.5 ${
                        isWork ? "work-stripe" : ""
                      }`}
                    >
                      <span
                        className="w-1 self-stretch rounded-full shrink-0"
                        style={{ backgroundColor: src?.color_hex || "#38bdf8" }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-100 truncate">{ev.title}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {new Date(ev.start_at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} ·{" "}
                          {formatEventTime(ev.start_at, ev.end_at, ev.all_day)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Workload By Person Fuel Gauges */}
          <div className="cmd-card rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Workload by Person
              </h2>
              {filterMember !== "all" && (
                <button
                  type="button"
                  onClick={() => setFilterMember("all")}
                  className="text-[11px] text-sky-400 hover:underline"
                >
                  Clear filter
                </button>
              )}
            </div>
            {members.length === 0 ? (
              <button
                type="button"
                onClick={() => onNavigate("hub")}
                className="w-full py-3 rounded-xl border border-dashed border-slate-700 text-xs text-slate-400 hover:text-sky-300 hover:border-sky-500/50"
              >
                + Add household members in Hub → Settings
              </button>
            ) : (
              <div className="space-y-2">
                {members.map((m) => {
                  const count = openTasks.filter((t) => t.assigned_member_id === m.id).length;
                  const urgent = openTasks.filter(
                    (t) =>
                      t.assigned_member_id === m.id &&
                      (t.urgency_band === "critical" || t.urgency_band === "high"),
                  ).length;
                  return (
                    <FuelGaugeBar
                      key={m.id}
                      label={m.name}
                      value={count}
                      max={workloadStats.maxCount}
                      color={m.color_hex}
                      rightText={urgent > 0 ? `${count} (${urgent} urgent)` : `${count} open`}
                      active={filterMember === m.id}
                      onClick={() => setFilterMember((prev) => (prev === m.id ? "all" : m.id))}
                    />
                  );
                })}
                {openTasks.some((t) => !t.assigned_member_id) && (
                  <FuelGaugeBar
                    label="Unassigned"
                    value={openTasks.filter((t) => !t.assigned_member_id).length}
                    max={workloadStats.maxCount}
                    color="#94a3b8"
                    active={filterMember === "unassigned"}
                    onClick={() =>
                      setFilterMember((prev) => (prev === "unassigned" ? "all" : "unassigned"))
                    }
                  />
                )}
              </div>
            )}
          </div>
        </div>

        {/* Left 2 columns: Priority Queue */}
        <div className="lg:col-span-2 lg:order-1 space-y-3">
          <div className="cmd-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-50">Priority Queue</h2>
                <p className="text-xs text-slate-400">What needs to get done, when, and by whom</p>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickAdd((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/20 border border-sky-400/40 text-sky-200 text-xs font-bold hover:bg-sky-500/30"
              >
                <Plus className="w-4 h-4" />
                Add Task
              </button>
            </div>

            {/* Collapsible Quick Add Task */}
            {showQuickAdd && (
              <div className="rounded-xl bg-slate-950/90 border border-slate-700 p-3 space-y-2.5">
                <input
                  type="text"
                  value={qaTitle}
                  onChange={(e) => setQaTitle(e.target.value)}
                  placeholder="What needs to get done? (e.g. Call pediatrician, Pay water bill)"
                  className="w-full px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <select
                    value={qaMember}
                    onChange={(e) => setQaMember(e.target.value)}
                    className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200"
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={qaUrgency}
                    onChange={(e) => setQaUrgency(e.target.value as typeof qaUrgency)}
                    className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="normal">Normal</option>
                    <option value="low">Low</option>
                  </select>
                  <select
                    value={qaCategory}
                    onChange={(e) => setQaCategory(e.target.value)}
                    className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 capitalize"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={qaDue}
                    onChange={(e) => setQaDue(e.target.value)}
                    className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowQuickAdd(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={qaBusy || !qaTitle.trim()}
                    onClick={handleQuickAdd}
                    className="px-4 py-1.5 rounded-lg bg-sky-400 text-slate-950 font-bold text-xs disabled:opacity-40"
                  >
                    {qaBusy ? "Saving..." : "Save Task"}
                  </button>
                </div>
              </div>
            )}

            {/* Compact Filters + Sort Bar */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter tasks, vendors, categories..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>
              <div className="flex gap-2">
                <select
                  value={filterCategory}
                  onChange={(e) => setFilterCategory(e.target.value)}
                  className="px-2.5 py-2 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-300 capitalize"
                >
                  <option value="all">All Categories</option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <div className="relative flex items-center">
                  <ArrowUpDown className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 pointer-events-none" />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                    className="pl-7 pr-2.5 py-2 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-300"
                  >
                    <option value="priority">Priority</option>
                    <option value="due">Due Date</option>
                    <option value="amount">Amount $</option>
                    <option value="newest">Newest</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Filter Chips */}
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", "All Open"],
                  ["urgent", "Critical & High"],
                  ["overdue", "Overdue / Today"],
                  ["money", "Has Amount $"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilterUrgency(k)}
                  className={`px-3 py-1 rounded-full text-xs font-medium border transition ${
                    filterUrgency === k
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Priority Task List */}
            {filteredTasks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 py-10 px-4 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-400/70 mx-auto" />
                <p className="text-sm font-semibold text-slate-300">All clear in this view</p>
                <p className="text-xs text-slate-500">
                  Snap physical mail or tap Add Task above to populate your prioritized queue.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredTasks.map((t) => {
                  const due = formatDueBadge(t.due_at);
                  const member = t.assigned_member_id ? memberMap.get(t.assigned_member_id) : null;
                  const entity = t.entity_id ? entityMap.get(t.entity_id) : null;
                  const money = formatMoney(t.amount_cents);

                  return (
                    <div
                      key={t.id}
                      className="rounded-2xl bg-slate-950/75 border border-slate-800/90 hover:border-slate-700 p-3.5 transition flex items-start gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => onToggleTaskDone(t)}
                        className="mt-0.5 text-slate-500 hover:text-emerald-400 transition shrink-0"
                        aria-label="Mark task done"
                      >
                        <Circle className="w-5 h-5" />
                      </button>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-sm font-semibold text-slate-100 leading-snug">
                            {t.title}
                          </div>
                          {money && (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-xs font-bold text-amber-300 shrink-0 tabular-nums">
                              {money}
                            </span>
                          )}
                        </div>

                        {t.description && (
                          <p className="text-xs text-slate-400 line-clamp-2">{t.description}</p>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <PriorityPill score={t.priority_score} band={t.urgency_band} />
                          <MemberBadge member={member} size="xs" />
                          {due.tone !== "none" && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                due.tone === "overdue"
                                  ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
                                  : due.tone === "today"
                                  ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                                  : "bg-slate-800 text-slate-300 border-slate-700"
                              }`}
                            >
                              {due.label}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-full text-[10px] capitalize bg-slate-900 text-slate-400 border border-slate-800">
                            {t.category}
                          </span>
                          {entity && (
                            <button
                              type="button"
                              onClick={() => onOpenEntity(entity)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-500/10 text-sky-300 border border-sky-500/30 hover:bg-sky-500/20"
                            >
                              <Building2 className="w-3 h-3" />
                              {entity.name}
                            </button>
                          )}
                          {t.action_url && (
                            <a
                              href={t.action_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-teal-500/15 text-teal-300 border border-teal-500/35 hover:bg-teal-500/25"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Act
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
