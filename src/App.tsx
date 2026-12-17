import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  Calendar,
  Camera,
  CheckSquare,
  Home,
  Inbox,
  LogOut,
  RefreshCw,
  SlidersHorizontal,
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
} from "./types/home";
import { invokeHomeFunction, supabase } from "./lib/supabase";
import { AuthScreen } from "./components/AuthScreen";
import { CommandDashboard } from "./components/CommandDashboard";
import { TriageInbox } from "./components/TriageInbox";
import { CalendarHub } from "./components/CalendarHub";
import { TasksAndHub } from "./components/TasksAndHub";
import { MailScannerModal } from "./components/MailScannerModal";
import { EntityDrawer } from "./components/EntityDrawer";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [tab, setTab] = useState<TabKey>("home");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [activeEntity, setActiveEntity] = useState<Entity | null>(null);

  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [ingestItems, setIngestItems] = useState<IngestItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [calendarSources, setCalendarSources] = useState<CalendarSource[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);

  const [loading, setLoading] = useState(false);
  const [schemaError, setSchemaError] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session ?? null);
      setAuthReady(true);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession ?? null);
      setAuthReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  const loadAll = useCallback(async () => {
    if (!session?.user) return;
    setLoading(true);
    setSchemaError(null);

    try {
      const [mRes, eRes, iRes, tRes, csRes, ceRes] = await Promise.all([
        supabase
          .from("household_members")
          .select("*")
          .eq("is_active", true)
          .order("sort_order", { ascending: true }),
        supabase.from("entities").select("*").order("name", { ascending: true }),
        supabase
          .from("ingest_items")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(150),
        supabase
          .from("tasks")
          .select("*")
          .order("priority_score", { ascending: false })
          .limit(200),
        supabase.from("calendar_sources").select("*").order("created_at", { ascending: true }),
        supabase
          .from("calendar_events")
          .select("*")
          .order("start_at", { ascending: true })
          .limit(400),
      ]);

      const firstErr = mRes.error || eRes.error || iRes.error || tRes.error || csRes.error || ceRes.error;
      if (firstErr) {
        setSchemaError(firstErr.message);
      } else {
        setMembers((mRes.data ?? []) as HouseholdMember[]);
        setEntities((eRes.data ?? []) as Entity[]);
        setIngestItems((iRes.data ?? []) as IngestItem[]);
        setTasks((tRes.data ?? []) as TaskItem[]);
        setCalendarSources((csRes.data ?? []) as CalendarSource[]);
        setCalendarEvents((ceRes.data ?? []) as CalendarEvent[]);
      }

      // Non-blocking check of Edge Function secret readiness
      invokeHomeFunction<ProviderStatus>("home-mgt-calendar-sync", { action: "status" })
        .then((st) => setProviderStatus(st))
        .catch(() => null);
    } finally {
      setLoading(false);
    }
  }, [session?.user]);

  useEffect(() => {
    if (session?.user) {
      loadAll();
    }
  }, [session?.user, loadAll]);

  async function handleToggleTaskDone(task: TaskItem) {
    const nextDone = task.status !== "done";
    const nextStatus = nextDone ? "done" : "todo";
    const completedAt = nextDone ? new Date().toISOString() : null;
    setTasks((prev) =>
      prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus, completed_at: completedAt } : t)),
    );
    await supabase
      .from("tasks")
      .update({ status: nextStatus, completed_at: completedAt })
      .eq("id", task.id);
  }

  async function handleQuickAddTask(payload: {
    title: string;
    assigned_member_id: string | null;
    category: string;
    due_at: string | null;
    urgency_band: "critical" | "high" | "normal" | "low";
  }) {
    if (!session?.user) return;
    const score =
      payload.urgency_band === "critical"
        ? 92
        : payload.urgency_band === "high"
        ? 75
        : payload.urgency_band === "normal"
        ? 50
        : 25;
    await supabase.from("tasks").insert({
      user_id: session.user.id,
      title: payload.title,
      assigned_member_id: payload.assigned_member_id,
      category: payload.category,
      due_at: payload.due_at,
      urgency_band: payload.urgency_band,
      priority_score: score,
      status: "todo",
    });
    await loadAll();
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-xs text-slate-400">
        Loading Home Command...
      </div>
    );
  }

  if (!session?.user) {
    return <AuthScreen />;
  }

  const triageBadge = ingestItems.filter(
    (i) => i.status === "needs_review" || i.status === "processing",
  ).length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-slate-950/85 backdrop-blur-md border-b border-slate-800/80 pt-safe">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setTab("home")}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-sky-400 via-teal-400 to-amber-400 p-[1.5px]">
              <div className="w-full h-full rounded-[10px] bg-slate-950 flex items-center justify-center">
                <Home className="w-4 h-4 text-sky-400" />
              </div>
            </div>
            <div>
              <div className="text-sm font-bold text-slate-50 leading-none">Home Command</div>
              <div className="text-[10px] text-slate-400 mt-0.5 hidden sm:block">
                Household Operations & Ingestion
              </div>
            </div>
          </button>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1 bg-slate-900/90 border border-slate-800 rounded-xl p-1">
            {(
              [
                ["home", "Command", Home],
                ["triage", "Triage", Inbox],
                ["calendar", "Calendar", Calendar],
                ["tasks", "Tasks", CheckSquare],
                ["hub", "Hub & Setup", SlidersHorizontal],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  tab === key
                    ? "bg-sky-500 text-slate-950"
                    : "text-slate-400 hover:text-slate-100"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
                {key === "triage" && triageBadge > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                      tab === key ? "bg-slate-950 text-sky-300" : "bg-amber-400 text-slate-950"
                    }`}
                  >
                    {triageBadge}
                  </span>
                )}
              </button>
            ))}
          </nav>

          {/* Right Utilities */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs"
            >
              <Camera className="w-3.5 h-3.5" />
              Quick Scan
            </button>
            <button
              type="button"
              onClick={() => loadAll()}
              disabled={loading}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
              title="Refresh data"
              aria-label="Refresh data"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-sky-400" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => supabase.auth.signOut()}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-300"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-5 pb-28 md:pb-10">
        {tab === "home" && (
          <CommandDashboard
            members={members}
            entities={entities}
            ingestItems={ingestItems}
            tasks={tasks}
            calendarSources={calendarSources}
            calendarEvents={calendarEvents}
            providerStatus={providerStatus}
            schemaError={schemaError}
            onNavigate={setTab}
            onOpenScanner={() => setScannerOpen(true)}
            onOpenEntity={setActiveEntity}
            onToggleTaskDone={handleToggleTaskDone}
            onQuickAddTask={handleQuickAddTask}
          />
        )}

        {tab === "triage" && (
          <TriageInbox
            items={ingestItems}
            members={members}
            entities={entities}
            calendarSources={calendarSources}
            onOpenScanner={() => setScannerOpen(true)}
            onOpenEntity={setActiveEntity}
            onRefresh={loadAll}
          />
        )}

        {tab === "calendar" && (
          <CalendarHub
            sources={calendarSources}
            events={calendarEvents}
            members={members}
            onRefresh={loadAll}
            onGoSettings={() => setTab("hub")}
          />
        )}

        {(tab === "tasks" || tab === "hub") && (
          <TasksAndHub
            mode={tab}
            userId={session.user.id}
            members={members}
            entities={entities}
            tasks={tasks}
            calendarSources={calendarSources}
            providerStatus={providerStatus}
            onOpenEntity={setActiveEntity}
            onToggleTaskDone={handleToggleTaskDone}
            onRefresh={loadAll}
          />
        )}
      </main>

      {/* iPhone Bottom Tab Bar with Central Quick-Scan Camera Button */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-slate-950/95 backdrop-blur-lg border-t border-slate-800/90 px-2 pt-1.5 pb-safe">
        <div className="grid grid-cols-5 items-end max-w-md mx-auto">
          <button
            type="button"
            onClick={() => setTab("home")}
            className={`flex flex-col items-center gap-0.5 py-1.5 ${
              tab === "home" ? "text-sky-400" : "text-slate-400"
            }`}
          >
            <Home className="w-5 h-5" />
            <span className="text-[10px] font-semibold">Home</span>
          </button>

          <button
            type="button"
            onClick={() => setTab("triage")}
            className={`relative flex flex-col items-center gap-0.5 py-1.5 ${
              tab === "triage" ? "text-sky-400" : "text-slate-400"
            }`}
          >
            <Inbox className="w-5 h-5" />
            {triageBadge > 0 && (
              <span className="absolute top-0.5 right-3 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-slate-950 text-[10px] font-extrabold flex items-center justify-center">
                {triageBadge}
              </span>
            )}
            <span className="text-[10px] font-semibold">Triage</span>
          </button>

          {/* Elevated Central Quick-Scan Button */}
          <div className="flex flex-col items-center -mt-5">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="w-14 h-14 rounded-2xl bg-gradient-to-br from-sky-400 via-teal-400 to-sky-500 text-slate-950 shadow-lg shadow-sky-500/30 flex items-center justify-center active:scale-95 transition border-4 border-slate-950"
              aria-label="Quick Scan Mail"
            >
              <Camera className="w-6 h-6" />
            </button>
            <span className="text-[10px] font-bold text-sky-300 mt-0.5">Scan</span>
          </div>

          <button
            type="button"
            onClick={() => setTab("calendar")}
            className={`flex flex-col items-center gap-0.5 py-1.5 ${
              tab === "calendar" ? "text-sky-400" : "text-slate-400"
            }`}
          >
            <Calendar className="w-5 h-5" />
            <span className="text-[10px] font-semibold">Calendar</span>
          </button>

          <button
            type="button"
            onClick={() => setTab("hub")}
            className={`flex flex-col items-center gap-0.5 py-1.5 ${
              tab === "hub" || tab === "tasks" ? "text-sky-400" : "text-slate-400"
            }`}
          >
            <SlidersHorizontal className="w-5 h-5" />
            <span className="text-[10px] font-semibold">Hub</span>
          </button>
        </div>
      </nav>

      {/* Batch Mail Scanner Modal */}
      <MailScannerModal
        open={scannerOpen}
        userId={session.user.id}
        members={members}
        onClose={() => setScannerOpen(false)}
        onGoToTriage={() => {
          setScannerOpen(false);
          setTab("triage");
        }}
        onScanSubmitted={() => {
          loadAll();
        }}
        onScanComplete={() => {
          loadAll();
        }}
      />

      {/* Entity / Vendor Timeline Slide-Over Drawer */}
      <EntityDrawer
        entity={activeEntity}
        ingestItems={ingestItems}
        tasks={tasks}
        events={calendarEvents}
        onClose={() => setActiveEntity(null)}
      />
    </div>
  );
}
