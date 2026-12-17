import { useState } from "react";
import {
  Building2,
  Calendar,
  CheckCircle2,
  Circle,
  ExternalLink,
  Lock,
  Phone,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import type {
  CalendarSource,
  Entity,
  HouseholdMember,
  ProviderStatus,
  TaskItem,
} from "../types/home";
import { formatDueBadge, formatMoney, MEMBER_COLORS } from "../lib/format";
import { invokeHomeFunction, supabase } from "../lib/supabase";
import { MemberBadge, PriorityPill } from "./Meters";

interface DiscoveredCal {
  id: string;
  name: string;
  color: string;
}

export function TasksAndHub({
  mode,
  userId,
  members,
  entities,
  tasks,
  calendarSources,
  providerStatus,
  onOpenEntity,
  onToggleTaskDone,
  onRefresh,
}: {
  mode: "tasks" | "hub";
  userId: string;
  members: HouseholdMember[];
  entities: Entity[];
  tasks: TaskItem[];
  calendarSources: CalendarSource[];
  providerStatus: ProviderStatus | null;
  onOpenEntity: (entity: Entity) => void;
  onToggleTaskDone: (task: TaskItem) => void;
  onRefresh: () => Promise<void>;
}) {
  const [hubSub, setHubSub] = useState<"entities" | "settings">("settings");
  const [taskStatusFilter, setTaskStatusFilter] = useState<"open" | "done">("open");

  // Household member form
  const [mName, setMName] = useState("");
  const [mRole, setMRole] = useState<HouseholdMember["role"]>("adult");
  const [mColor, setMColor] = useState(MEMBER_COLORS[0]);
  const [mBusy, setMBusy] = useState(false);

  // Calendar discovery & connection state
  const [discoveredApple, setDiscoveredApple] = useState<DiscoveredCal[]>([]);
  const [discoveredGoogle, setDiscoveredGoogle] = useState<DiscoveredCal[]>([]);
  const [calBusy, setCalBusy] = useState<string | null>(null);
  const [calMsg, setCalMsg] = useState<string | null>(null);

  // Work ICS form
  const [icsName, setIcsName] = useState("Work Outlook");
  const [icsUrl, setIcsUrl] = useState("");
  const [icsMask, setIcsMask] = useState<"free_busy" | "title_only" | "full">("free_busy");
  const [icsIsWork, setIcsIsWork] = useState(true);

  const memberMap = new Map(members.map((m) => [m.id, m]));
  const entityMap = new Map(entities.map((e) => [e.id, e]));

  async function addMember() {
    if (!mName.trim()) return;
    setMBusy(true);
    try {
      const parts = mName.trim().split(/\s+/);
      const initials =
        parts.length > 1
          ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
          : mName.trim().slice(0, 2).toUpperCase();
      await supabase.from("household_members").insert({
        user_id: userId,
        name: mName.trim(),
        initials,
        color_hex: mColor,
        role: mRole,
        sort_order: members.length,
      });
      setMName("");
      setMColor(MEMBER_COLORS[(members.length + 1) % MEMBER_COLORS.length]);
      await onRefresh();
    } finally {
      setMBusy(false);
    }
  }

  async function archiveMember(id: string) {
    await supabase.from("household_members").update({ is_active: false }).eq("id", id);
    await onRefresh();
  }

  async function discoverProvider(provider: "apple" | "google") {
    setCalBusy(provider);
    setCalMsg(null);
    try {
      const res = await invokeHomeFunction<{ calendars: DiscoveredCal[] }>("home-mgt-calendar-sync", {
        action: provider === "apple" ? "discover_apple" : "discover_google",
      });
      if (provider === "apple") setDiscoveredApple(res.calendars ?? []);
      else setDiscoveredGoogle(res.calendars ?? []);
      if (!res.calendars?.length) {
        setCalMsg(`Connected to ${provider}, but no calendars were returned.`);
      }
    } catch (err) {
      setCalMsg(err instanceof Error ? err.message : `Could not discover ${provider} calendars`);
    } finally {
      setCalBusy(null);
    }
  }

  async function linkDiscoveredCalendar(provider: "apple_caldav" | "google", cal: DiscoveredCal) {
    setCalBusy(cal.id);
    setCalMsg(null);
    try {
      const hasDefault = calendarSources.some((s) => s.is_default_write);
      const { error } = await supabase.from("calendar_sources").insert({
        user_id: userId,
        provider,
        display_name: cal.name,
        color_hex: cal.color || "#38bdf8",
        external_calendar_id: cal.id,
        sync_direction: "two_way",
        is_default_write: !hasDefault,
        is_enabled: true,
      });
      if (error) throw error;
      setCalMsg(`Linked "${cal.name}" (2-way sync). Hit Sync Now on the Calendar tab!`);
      await onRefresh();
    } catch (err) {
      setCalMsg(err instanceof Error ? err.message : "Failed to link calendar");
    } finally {
      setCalBusy(null);
    }
  }

  async function addIcsFeed() {
    if (!icsName.trim() || !icsUrl.trim()) return;
    setCalBusy("ics");
    setCalMsg(null);
    try {
      const { error } = await supabase.from("calendar_sources").insert({
        user_id: userId,
        provider: "ics_readonly",
        display_name: icsName.trim(),
        color_hex: icsIsWork ? "#94a3b8" : "#a78bfa",
        external_calendar_id: icsUrl.trim(),
        sync_direction: "read_only",
        is_work_boundary: icsIsWork,
        work_mask_mode: icsMask,
        is_enabled: true,
      });
      if (error) throw error;
      setIcsUrl("");
      setCalMsg("Added read-only .ics calendar feed. Syncing now...");
      await invokeHomeFunction("home-mgt-calendar-sync", { action: "sync_all" }).catch(() => null);
      await onRefresh();
    } catch (err) {
      setCalMsg(err instanceof Error ? err.message : "Failed to add .ics feed");
    } finally {
      setCalBusy(null);
    }
  }

  async function createLocalCalendar() {
    setCalBusy("local");
    try {
      const hasDefault = calendarSources.some((s) => s.is_default_write);
      await supabase.from("calendar_sources").insert({
        user_id: userId,
        provider: "local",
        display_name: "Home Schedule",
        color_hex: "#2dd4bf",
        sync_direction: "local_only",
        is_default_write: !hasDefault,
        is_enabled: true,
      });
      await onRefresh();
    } finally {
      setCalBusy(null);
    }
  }

  async function setDefaultWrite(id: string) {
    await supabase.from("calendar_sources").update({ is_default_write: false }).eq("user_id", userId);
    await supabase.from("calendar_sources").update({ is_default_write: true }).eq("id", id);
    await onRefresh();
  }

  async function removeCalendarSource(id: string) {
    await supabase.from("calendar_sources").delete().eq("id", id);
    await onRefresh();
  }

  if (mode === "tasks") {
    const shown = tasks
      .filter((t) => (taskStatusFilter === "open" ? t.status !== "done" && t.status !== "archived" : t.status === "done"))
      .sort((a, b) => b.priority_score - a.priority_score);

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-50">Household Tasks</h1>
            <p className="text-xs text-slate-400">All open and completed items across the house</p>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-slate-900 border border-slate-800">
            {(["open", "done"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTaskStatusFilter(k)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize ${
                  taskStatusFilter === k ? "bg-sky-500 text-slate-950" : "text-slate-400"
                }`}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        {shown.length === 0 ? (
          <div className="cmd-card rounded-2xl p-8 text-center text-xs text-slate-400">
            No {taskStatusFilter} tasks right now.
          </div>
        ) : (
          <div className="space-y-2.5">
            {shown.map((t) => {
              const due = formatDueBadge(t.due_at);
              const member = t.assigned_member_id ? memberMap.get(t.assigned_member_id) : null;
              const entity = t.entity_id ? entityMap.get(t.entity_id) : null;
              const money = formatMoney(t.amount_cents);
              return (
                <div
                  key={t.id}
                  className="cmd-card rounded-2xl p-3.5 flex items-start gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onToggleTaskDone(t)}
                    className="mt-0.5 text-slate-400 hover:text-emerald-400 shrink-0"
                  >
                    {t.status === "done" ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                    ) : (
                      <Circle className="w-5 h-5" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className={`text-sm font-semibold ${t.status === "done" ? "line-through text-slate-500" : "text-slate-100"}`}>
                        {t.title}
                      </div>
                      {money && (
                        <span className="text-xs font-bold text-amber-300 tabular-nums">{money}</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PriorityPill score={t.priority_score} band={t.urgency_band} />
                      <MemberBadge member={member} size="xs" />
                      {due.tone !== "none" && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                          {due.label}
                        </span>
                      )}
                      {entity && (
                        <button
                          type="button"
                          onClick={() => onOpenEntity(entity)}
                          className="text-[10px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300"
                        >
                          {entity.name}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // HUB MODE: Vendors/Entities + Settings/Connections
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-bold text-slate-50">Hub & Connections</h1>
        <div className="inline-flex p-1 rounded-xl bg-slate-900 border border-slate-800">
          <button
            type="button"
            onClick={() => setHubSub("settings")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              hubSub === "settings" ? "bg-sky-500 text-slate-950" : "text-slate-400"
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            Setup & Calendars
          </button>
          <button
            type="button"
            onClick={() => setHubSub("entities")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              hubSub === "entities" ? "bg-sky-500 text-slate-950" : "text-slate-400"
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Vendors ({entities.length})
          </button>
        </div>
      </div>

      {hubSub === "entities" ? (
        <div className="space-y-3">
          {entities.length === 0 ? (
            <div className="cmd-card rounded-2xl p-8 text-center text-xs text-slate-400">
              Vendors, utilities, doctors, and pharmacies are automatically created and linked as you scan mail.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {entities.map((ent) => (
                <div key={ent.id} className="cmd-card rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenEntity(ent)}
                        className="text-sm font-bold text-slate-100 hover:text-sky-300 text-left"
                      >
                        {ent.name}
                      </button>
                      <div className="text-[11px] text-slate-400 capitalize mt-0.5">
                        {ent.entity_type.replace("_", " ")}
                        {ent.account_hint ? ` · •••• ${ent.account_hint}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenEntity(ent)}
                      className="text-xs font-semibold text-sky-400 hover:underline shrink-0"
                    >
                      Timeline →
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ent.portal_url && (
                      <a
                        href={ent.portal_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-300 text-[11px] font-medium"
                      >
                        <ExternalLink className="w-3 h-3" /> Portal
                      </a>
                    )}
                    {ent.phone && (
                      <a
                        href={`tel:${ent.phone.replace(/[^0-9+]/g, "")}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 text-[11px] font-medium"
                      >
                        <Phone className="w-3 h-3" /> {ent.phone}
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Live Secret / Integration Health */}
          <div className="cmd-card rounded-2xl p-4 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-sky-400" />
              Supabase Edge Function Connections
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  ["Gemini Vision AI", providerStatus?.gemini_configured, "GEMINI_API_KEY"],
                  ["Apple iCloud CalDAV", providerStatus?.apple_caldav_configured, "APPLE_CALDAV_*"],
                  ["Google Calendar API", providerStatus?.google_configured, "GOOGLE_CLIENT_*"],
                ] as const
              ).map(([label, ok, hint]) => (
                <div
                  key={label}
                  className={`rounded-xl p-3 border ${
                    ok
                      ? "bg-emerald-500/10 border-emerald-500/35"
                      : "bg-slate-950/70 border-slate-800"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-slate-100">{label}</span>
                    <span className={ok ? "text-emerald-400" : "text-amber-400"}>
                      {ok ? "Ready" : "Needs Secret"}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono mt-1">{hint}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Household Members */}
          <div className="cmd-card rounded-2xl p-4 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-teal-400" />
              Household Members (Who / Workload Gauges)
            </h2>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => (
                <div
                  key={m.id}
                  className="inline-flex items-center gap-2 pl-2 pr-1.5 py-1 rounded-full bg-slate-950 border border-slate-800"
                >
                  <MemberBadge member={m} />
                  <span className="text-[10px] text-slate-500 capitalize">{m.role}</span>
                  <button
                    type="button"
                    onClick={() => archiveMember(m.id)}
                    className="p-1 text-slate-500 hover:text-rose-400"
                    title="Archive member"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
              <input
                type="text"
                value={mName}
                onChange={(e) => setMName(e.target.value)}
                placeholder="Name (e.g. Mark, Sarah)"
                className="sm:col-span-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-100"
              />
              <select
                value={mRole}
                onChange={(e) => setMRole(e.target.value as HouseholdMember["role"])}
                className="px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
              >
                <option value="admin">Admin</option>
                <option value="adult">Adult</option>
                <option value="child">Child</option>
                <option value="pet">Pet</option>
                <option value="caregiver">Caregiver</option>
              </select>
              <button
                type="button"
                disabled={mBusy || !mName.trim()}
                onClick={addMember}
                className="px-3 py-2 rounded-xl bg-sky-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1 disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" /> Add Person
              </button>
            </div>
            <div className="flex gap-1.5">
              {MEMBER_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setMColor(hex)}
                  className={`w-6 h-6 rounded-full border-2 transition ${
                    mColor === hex ? "border-white scale-110" : "border-transparent opacity-70"
                  }`}
                  style={{ backgroundColor: hex }}
                  aria-label={`Color ${hex}`}
                />
              ))}
            </div>
          </div>

          {/* Multi-Calendar Connections */}
          <div className="cmd-card rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-amber-400" />
                Connected Calendars ({calendarSources.length})
              </h2>
              <button
                type="button"
                disabled={calBusy === "local"}
                onClick={createLocalCalendar}
                className="text-xs font-semibold text-teal-300 hover:underline"
              >
                + Add Local Home Calendar
              </button>
            </div>

            {calMsg && (
              <div className="rounded-xl bg-sky-500/12 border border-sky-500/35 px-3 py-2 text-xs text-sky-200">
                {calMsg}
              </div>
            )}

            {/* Existing Sources */}
            {calendarSources.length > 0 && (
              <div className="space-y-2">
                {calendarSources.map((src) => (
                  <div
                    key={src.id}
                    className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: src.color_hex }} />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                          <span className="truncate">{src.display_name}</span>
                          {src.is_default_write && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px]">
                              Default Write
                            </span>
                          )}
                          {src.is_work_boundary && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] inline-flex items-center gap-0.5">
                              <Lock className="w-2.5 h-2.5" /> {src.work_mask_mode}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {src.provider} · {src.sync_direction} · Status: {src.sync_status}
                          {src.sync_error ? ` (${src.sync_error})` : ""}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {src.sync_direction !== "read_only" && !src.is_default_write && (
                        <button
                          type="button"
                          onClick={() => setDefaultWrite(src.id)}
                          className="text-[11px] text-sky-400 hover:underline"
                        >
                          Set Default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeCalendarSource(src.id)}
                        className="p-1.5 rounded-lg bg-slate-900 text-slate-500 hover:text-rose-400"
                        title="Remove calendar"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Discover Apple & Google */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={calBusy === "apple"}
                onClick={() => discoverProvider("apple")}
                className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-100 flex items-center justify-center gap-2"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${calBusy === "apple" ? "animate-spin" : ""}`} />
                Discover Apple iCloud Calendars
              </button>
              <button
                type="button"
                disabled={calBusy === "google"}
                onClick={() => discoverProvider("google")}
                className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-100 flex items-center justify-center gap-2"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${calBusy === "google" ? "animate-spin" : ""}`} />
                Discover Google Calendars
              </button>
            </div>

            {discoveredApple.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-bold text-sky-300">Apple iCloud Calendars Found:</div>
                {discoveredApple.map((c) => (
                  <div key={c.id} className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-2 text-xs">
                    <span className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                      {c.name}
                    </span>
                    <button
                      type="button"
                      disabled={calBusy === c.id}
                      onClick={() => linkDiscoveredCalendar("apple_caldav", c)}
                      className="px-2.5 py-1 rounded-lg bg-sky-400 text-slate-950 font-bold text-[11px]"
                    >
                      Link 2-Way
                    </button>
                  </div>
                ))}
              </div>
            )}

            {discoveredGoogle.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-bold text-emerald-300">Google Calendars Found:</div>
                {discoveredGoogle.map((c) => (
                  <div key={c.id} className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-2 text-xs">
                    <span className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                      {c.name}
                    </span>
                    <button
                      type="button"
                      disabled={calBusy === c.id}
                      onClick={() => linkDiscoveredCalendar("google", c)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-400 text-slate-950 font-bold text-[11px]"
                    >
                      Link 2-Way
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Add Work Outlook / Read-Only .ics */}
            <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3.5 space-y-2.5">
              <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                Add Work Outlook or Read-Only `.ics` Feed
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={icsName}
                  onChange={(e) => setIcsName(e.target.value)}
                  placeholder="Label (e.g. Work Outlook)"
                  className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
                />
                <select
                  value={icsMask}
                  onChange={(e) => setIcsMask(e.target.value as typeof icsMask)}
                  className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200"
                >
                  <option value="free_busy">Work Mask: Free/Busy Only (Recommended)</option>
                  <option value="title_only">Work Mask: Title Only</option>
                  <option value="full">No Masking (Personal .ics)</option>
                </select>
              </div>
              <input
                type="url"
                value={icsUrl}
                onChange={(e) => setIcsUrl(e.target.value)}
                placeholder="https://outlook.office365.com/.../calendar.ics"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100"
              />
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs text-slate-400">
                  <input
                    type="checkbox"
                    checked={icsIsWork}
                    onChange={(e) => setIcsIsWork(e.target.checked)}
                    className="accent-sky-400"
                  />
                  Treat as Work Boundary calendar
                </label>
                <button
                  type="button"
                  disabled={calBusy === "ics" || !icsUrl.trim()}
                  onClick={addIcsFeed}
                  className="px-3.5 py-1.5 rounded-lg bg-sky-400 text-slate-950 font-bold text-xs disabled:opacity-40"
                >
                  Add Feed
                </button>
              </div>
            </div>
          </div>

          {/* Upcoming Phases Preview */}
          <div className="cmd-card rounded-2xl p-4 space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-sky-400" />
              Next Modules on Your Roadmap
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <div className="font-bold text-slate-200">Phase 2 · Email & Digest</div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Gmail label/filter sync + forward-to-ingest address for iCloud + daily digest email.
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <div className="font-bold text-slate-200">Phase 3 · Bills & Grocery</div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Utility payment plans, budget meters, grocery tracker & shareable live shopping list.
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
                <div className="font-bold text-slate-200">Phase 4 · Meds & Trends</div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Rx refill countdown meters, 1-tap pharmacy links, cross-source trends & component sharing.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
