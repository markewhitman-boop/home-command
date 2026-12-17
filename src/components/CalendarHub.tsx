import { useMemo, useState } from "react";
import {
  Calendar as CalIcon,
  ChevronLeft,
  ChevronRight,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import type { CalendarEvent, CalendarSource, HouseholdMember } from "../types/home";
import { formatDayHeader, formatEventTime } from "../lib/format";
import { invokeHomeFunction } from "../lib/supabase";
import { MemberBadge } from "./Meters";

export function CalendarHub({
  sources,
  events,
  members,
  onRefresh,
  onGoSettings,
}: {
  sources: CalendarSource[];
  events: CalendarEvent[];
  members: HouseholdMember[];
  onRefresh: () => Promise<void>;
  onGoSettings: () => void;
}) {
  const [view, setView] = useState<"agenda" | "week" | "month">("agenda");
  const [enabledSourceIds, setEnabledSourceIds] = useState<Set<string> | null>(null);
  const [memberFilter, setMemberFilter] = useState<string>("all");
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  // Add Appointment Modal
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState("");
  const [dateStr, setDateStr] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState("10:00");
  const [endTime, setEndTime] = useState("11:00");
  const [allDay, setAllDay] = useState(false);
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [eventType, setEventType] = useState<"appointment" | "event" | "bill_due" | "med_refill">("appointment");
  const [targetSourceId, setTargetSourceId] = useState<string>("");
  const [assignedMemberId, setAssignedMemberId] = useState<string>("");
  const [reminderMinutes, setReminderMinutes] = useState<number>(60);
  const [saving, setSaving] = useState(false);
  const [modalErr, setModalErr] = useState<string | null>(null);

  const sourceMap = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const writableSources = useMemo(
    () => sources.filter((s) => s.is_enabled && s.sync_direction !== "read_only"),
    [sources],
  );

  function isSourceVisible(id: string) {
    if (!enabledSourceIds) return true;
    return enabledSourceIds.has(id);
  }

  function toggleSource(id: string) {
    setEnabledSourceIds((prev) => {
      const next = new Set(prev ?? sources.map((s) => s.id));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const filteredEvents = useMemo(() => {
    return events
      .filter((e) => isSourceVisible(e.calendar_source_id))
      .filter((e) => (memberFilter === "all" ? true : e.assigned_member_id === memberFilter))
      .sort((a, b) => a.start_at.localeCompare(b.start_at));
  }, [events, enabledSourceIds, memberFilter, sources]);

  // Group by local day for Agenda view (from today forward 30 days)
  const agendaGroups = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const groups = new Map<string, CalendarEvent[]>();
    for (const ev of filteredEvents) {
      const d = new Date(ev.start_at);
      if (d.getTime() < startOfToday.getTime() - 86400000) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const list = groups.get(key) ?? [];
      list.push(ev);
      groups.set(key, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredEvents]);

  // 7-day week window starting from Sunday of anchorDate
  const weekDays = useMemo(() => {
    const start = new Date(anchorDate);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - start.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [anchorDate]);

  // Month grid cells
  const monthCells = useMemo(() => {
    const y = anchorDate.getFullYear();
    const m = anchorDate.getMonth();
    const first = new Date(y, m, 1);
    const startOffset = first.getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const cells: Array<Date | null> = [];
    for (let i = 0; i < startOffset; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(y, m, d));
    return cells;
  }, [anchorDate]);

  function eventsForDate(dt: Date) {
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    return filteredEvents.filter((ev) => {
      const s = new Date(ev.start_at);
      const sKey = `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, "0")}-${String(s.getDate()).padStart(2, "0")}`;
      return sKey === key;
    });
  }

  async function handleSyncAll() {
    setSyncing(true);
    setSyncNotice(null);
    try {
      const res = await invokeHomeFunction<{ results: Array<{ name: string; count: number; error?: string }> }>(
        "home-mgt-calendar-sync",
        { action: "sync_all" },
      );
      const total = (res.results ?? []).reduce((s, r) => s + r.count, 0);
      const errs = (res.results ?? []).filter((r) => r.error);
      setSyncNotice(
        errs.length > 0
          ? `Synced ${total} events with ${errs.length} source error(s): ${errs[0].error}`
          : `Synced ${total} events across ${res.results?.length ?? 0} calendar(s).`,
      );
      await onRefresh();
    } catch (err) {
      setSyncNotice(err instanceof Error ? err.message : "Calendar sync failed");
    } finally {
      setSyncing(false);
    }
  }

  function openAddModal() {
    const def =
      writableSources.find((s) => s.is_default_write) || writableSources[0] || sources[0] || null;
    setTargetSourceId(def?.id || "");
    setModalErr(null);
    setShowAdd(true);
  }

  async function handleCreateEvent() {
    if (!title.trim() || !targetSourceId) return;
    setSaving(true);
    setModalErr(null);
    try {
      const startIso = allDay
        ? `${dateStr}T00:00:00.000Z`
        : new Date(`${dateStr}T${startTime}:00`).toISOString();
      const endIso = allDay
        ? `${dateStr}T23:59:00.000Z`
        : new Date(`${dateStr}T${endTime}:00`).toISOString();

      await invokeHomeFunction("home-mgt-calendar-sync", {
        action: "push_event",
        calendar_source_id: targetSourceId,
        title: title.trim(),
        description: description.trim() || null,
        location: location.trim() || null,
        start_at: startIso,
        end_at: endIso,
        all_day: allDay,
        event_type: eventType,
        assigned_member_id: assignedMemberId || null,
        reminder_minutes: reminderMinutes,
      });

      setTitle("");
      setLocation("");
      setDescription("");
      setShowAdd(false);
      await onRefresh();
    } catch (err) {
      setModalErr(err instanceof Error ? err.message : "Could not save event");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="text-lg font-bold text-slate-50">Unified Family Calendar</h1>
          <p className="text-xs text-slate-400">
            Apple Calendar · Google Calendar · Work Outlook (Free/Busy)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={syncing || sources.length === 0}
            onClick={handleSyncAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-sky-400" : ""}`} />
            Sync
          </button>
          <button
            type="button"
            onClick={openAddModal}
            disabled={sources.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs disabled:opacity-40"
          >
            <Plus className="w-4 h-4" />
            Appointment
          </button>
        </div>
      </div>

      {syncNotice && (
        <div className="rounded-xl bg-sky-500/12 border border-sky-500/35 px-3.5 py-2.5 text-xs text-sky-200">
          {syncNotice}
        </div>
      )}

      {/* Empty sources CTA */}
      {sources.length === 0 ? (
        <div className="cmd-card rounded-2xl p-6 text-center space-y-3">
          <CalIcon className="w-10 h-10 text-teal-400 mx-auto" />
          <div className="text-sm font-bold text-slate-100">Connect Your Calendars</div>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            Link your Apple iCloud calendars (2-way), Google calendars (2-way), a read-only Work Outlook `.ics` feed, or create a Local Home calendar to start scheduling.
          </p>
          <button
            type="button"
            onClick={onGoSettings}
            className="px-4 py-2.5 rounded-xl bg-sky-400 text-slate-950 font-bold text-xs"
          >
            Open Calendar Setup →
          </button>
        </div>
      ) : (
        <>
          {/* View Toggle + Source & Member Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-1 rounded-xl bg-slate-900 border border-slate-800">
              {(["agenda", "week", "month"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition ${
                    view === v ? "bg-sky-500 text-slate-950" : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>

            {view !== "agenda" && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = new Date(anchorDate);
                    if (view === "week") next.setDate(next.getDate() - 7);
                    else next.setMonth(next.getMonth() - 1);
                    setAnchorDate(next);
                  }}
                  className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-bold text-slate-200 min-w-[115px] text-center">
                  {anchorDate.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = new Date(anchorDate);
                    if (view === "week") next.setDate(next.getDate() + 7);
                    else next.setMonth(next.getMonth() + 1);
                    setAnchorDate(next);
                  }}
                  className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {members.length > 0 && (
              <select
                value={memberFilter}
                onChange={(e) => setMemberFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300"
              >
                <option value="all">All Family</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Source Chips */}
          <div className="flex flex-wrap gap-1.5">
            {sources.map((src) => {
              const active = isSourceVisible(src.id);
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => toggleSource(src.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                    active
                      ? "bg-slate-900 border-slate-700 text-slate-100"
                      : "bg-slate-950 border-slate-800/70 text-slate-500 opacity-60"
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: src.color_hex }} />
                  {src.display_name}
                  {src.is_work_boundary && <Lock className="w-3 h-3 text-slate-400" />}
                </button>
              );
            })}
          </div>

          {/* AGENDA VIEW */}
          {view === "agenda" && (
            <div className="space-y-4">
              {agendaGroups.length === 0 ? (
                <div className="cmd-card rounded-2xl p-8 text-center text-xs text-slate-400">
                  No upcoming events synced yet. Hit <strong>Sync</strong> above or add an appointment.
                </div>
              ) : (
                agendaGroups.map(([dayKey, dayEvents]) => (
                  <div key={dayKey} className="space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-sky-400 px-1">
                      {formatDayHeader(new Date(`${dayKey}T12:00:00`))}
                    </div>
                    <div className="space-y-2">
                      {dayEvents.map((ev) => {
                        const src = sourceMap.get(ev.calendar_source_id);
                        const member = ev.assigned_member_id ? memberMap.get(ev.assigned_member_id) : null;
                        const isWork = ev.event_type === "work_busy" || src?.is_work_boundary;
                        return (
                          <div
                            key={ev.id}
                            className={`cmd-card rounded-2xl p-3.5 flex items-start gap-3 ${
                              isWork ? "work-stripe border-slate-700/80" : ""
                            }`}
                          >
                            <span
                              className="w-1.5 self-stretch rounded-full shrink-0"
                              style={{ backgroundColor: src?.color_hex || "#38bdf8" }}
                            />
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-start justify-between gap-2">
                                <div className="text-sm font-semibold text-slate-100">{ev.title}</div>
                                <span className="text-[11px] font-medium text-slate-400 shrink-0 tabular-nums">
                                  {formatEventTime(ev.start_at, ev.end_at, ev.all_day)}
                                </span>
                              </div>
                              {ev.location && (
                                <div className="text-xs text-slate-400 flex items-center gap-1">
                                  <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                  <span className="truncate">{ev.location}</span>
                                </div>
                              )}
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                                  {src?.display_name || "Calendar"}
                                </span>
                                {member && <MemberBadge member={member} size="xs" />}
                                {ev.event_type !== "event" && (
                                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-300 border border-teal-500/30 capitalize">
                                    {ev.event_type.replace("_", " ")}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 7-DAY WEEK VIEW */}
          {view === "week" && (
            <div className="grid grid-cols-1 md:grid-cols-7 gap-2">
              {weekDays.map((day) => {
                const dayEvts = eventsForDate(day);
                const isToday = day.toDateString() === new Date().toDateString();
                return (
                  <div
                    key={day.toISOString()}
                    className={`cmd-card rounded-2xl p-2.5 min-h-[120px] flex flex-col gap-1.5 ${
                      isToday ? "border-sky-400/70" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between pb-1 border-b border-slate-800">
                      <span className="text-[11px] font-semibold text-slate-400">
                        {day.toLocaleDateString("en-US", { weekday: "short" })}
                      </span>
                      <span
                        className={`text-xs font-bold px-1.5 py-0.5 rounded-md ${
                          isToday ? "bg-sky-400 text-slate-950" : "text-slate-200"
                        }`}
                      >
                        {day.getDate()}
                      </span>
                    </div>
                    {dayEvts.length === 0 ? (
                      <span className="text-[10px] text-slate-600 mt-1">Open</span>
                    ) : (
                      dayEvts.map((ev) => {
                        const src = sourceMap.get(ev.calendar_source_id);
                        return (
                          <div
                            key={ev.id}
                            className="rounded-lg px-2 py-1 text-[11px] bg-slate-950/90 border-l-2"
                            style={{ borderLeftColor: src?.color_hex || "#38bdf8" }}
                          >
                            <div className="font-semibold text-slate-100 truncate">{ev.title}</div>
                            <div className="text-[10px] text-slate-400">
                              {ev.all_day
                                ? "All day"
                                : new Date(ev.start_at).toLocaleTimeString("en-US", {
                                    hour: "numeric",
                                    minute: "2-digit",
                                  })}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* MONTH GRID VIEW */}
          {view === "month" && (
            <div className="cmd-card rounded-2xl p-3">
              <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-slate-500 mb-2">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {monthCells.map((cell, idx) => {
                  if (!cell) return <div key={`empty-${idx}`} className="min-h-[68px]" />;
                  const dayEvts = eventsForDate(cell);
                  const isToday = cell.toDateString() === new Date().toDateString();
                  return (
                    <div
                      key={cell.toISOString()}
                      className={`min-h-[68px] rounded-xl p-1.5 border ${
                        isToday
                          ? "bg-sky-500/10 border-sky-400/60"
                          : "bg-slate-950/60 border-slate-800/70"
                      }`}
                    >
                      <div className={`text-[11px] font-bold mb-1 ${isToday ? "text-sky-300" : "text-slate-300"}`}>
                        {cell.getDate()}
                      </div>
                      <div className="space-y-0.5">
                        {dayEvts.slice(0, 3).map((ev) => {
                          const src = sourceMap.get(ev.calendar_source_id);
                          return (
                            <div
                              key={ev.id}
                              className="text-[9px] px-1 py-0.5 rounded truncate font-medium text-slate-950"
                              style={{ backgroundColor: src?.color_hex || "#38bdf8" }}
                            >
                              {ev.title}
                            </div>
                          );
                        })}
                        {dayEvts.length > 3 && (
                          <div className="text-[9px] text-slate-400">+{dayEvts.length - 3} more</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* Add Appointment Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-slate-900 rounded-t-3xl sm:rounded-3xl border border-slate-800 p-5 space-y-4 pb-safe shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-50">New Appointment / Reminder</h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Title (e.g. Pediatrician checkup, Furnace tune-up)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100"
              />

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Target Calendar</label>
                  <select
                    value={targetSourceId}
                    onChange={(e) => setTargetSourceId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
                  >
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.display_name} ({s.sync_direction === "two_way" ? "2-way sync" : s.provider})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Type</label>
                  <select
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value as typeof eventType)}
                    className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
                  >
                    <option value="appointment">Appointment</option>
                    <option value="event">Family Event</option>
                    <option value="bill_due">Bill Due Reminder</option>
                    <option value="med_refill">Med Refill Reminder</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 items-center">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Date</label>
                  <input
                    type="date"
                    value={dateStr}
                    onChange={(e) => setDateStr(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-300 mt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allDay}
                    onChange={(e) => setAllDay(e.target.checked)}
                    className="accent-sky-400 w-4 h-4"
                  />
                  All-day event
                </label>
              </div>

              {!allDay && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Start</label>
                    <input
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">End</label>
                    <input
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={assignedMemberId}
                  onChange={(e) => setAssignedMemberId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
                >
                  <option value="">Who: Everyone</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <select
                  value={reminderMinutes}
                  onChange={(e) => setReminderMinutes(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
                >
                  <option value={15}>Alert: 15 min before</option>
                  <option value={60}>Alert: 1 hour before</option>
                  <option value={1440}>Alert: 1 day before</option>
                  <option value={0}>No alert</option>
                </select>
              </div>

              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Location (optional)"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
              />
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Notes (optional)"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
              />
            </div>

            {modalErr && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">
                {modalErr}
              </div>
            )}

            <button
              type="button"
              disabled={saving || !title.trim() || !targetSourceId}
              onClick={handleCreateEvent}
              className="w-full py-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm disabled:opacity-40"
            >
              {saving ? "Saving & Pushing..." : "Save to Calendar"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
