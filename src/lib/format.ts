import type { UrgencyBand } from "../types/home";

export function formatMoney(cents: number | null | undefined): string | null {
  if (cents === null || cents === undefined || Number.isNaN(cents)) return null;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(cents / 100);
}

export function formatDueBadge(isoDateOrTs: string | null | undefined): {
  label: string;
  tone: "overdue" | "today" | "soon" | "future" | "none";
  daysDiff: number | null;
} {
  if (!isoDateOrTs) return { label: "No date", tone: "none", daysDiff: null };
  const datePart = isoDateOrTs.slice(0, 10);
  const [y, m, d] = datePart.split("-").map(Number);
  if (!y || !m || !d) return { label: "No date", tone: "none", daysDiff: null };

  const now = new Date();
  const todayLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetLocal = new Date(y, m - 1, d);
  const days = Math.round((targetLocal.getTime() - todayLocal.getTime()) / 86400000);

  if (days < 0) return { label: `Overdue ${Math.abs(days)}d`, tone: "overdue", daysDiff: days };
  if (days === 0) return { label: "Due Today", tone: "today", daysDiff: 0 };
  if (days === 1) return { label: "Tomorrow", tone: "soon", daysDiff: 1 };
  if (days <= 7) return { label: `In ${days}d`, tone: "soon", daysDiff: days };
  return {
    label: targetLocal.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    tone: "future",
    daysDiff: days,
  };
}

export function formatEventTime(startIso: string, endIso: string, allDay: boolean): string {
  if (allDay) return "All day";
  const s = new Date(startIso);
  const e = new Date(endIso);
  const fmt = (dt: Date) =>
    dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${fmt(s)} – ${fmt(e)}`;
}

export function formatDayHeader(isoOrDate: string | Date): string {
  const dt = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const diff = Math.round((startTarget - startToday) / 86400000);
  if (diff === 0) return `Today · ${dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}`;
  if (diff === 1) return `Tomorrow · ${dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}`;
  if (diff === -1) return `Yesterday · ${dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}`;
  return dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

export function urgencyStyles(band: UrgencyBand): {
  bg: string;
  text: string;
  border: string;
  ring: string;
  label: string;
} {
  switch (band) {
    case "critical":
      return {
        bg: "bg-rose-500/15",
        text: "text-rose-300",
        border: "border-rose-500/40",
        ring: "#f43f5e",
        label: "Critical",
      };
    case "high":
      return {
        bg: "bg-amber-500/15",
        text: "text-amber-300",
        border: "border-amber-500/40",
        ring: "#f59e0b",
        label: "High",
      };
    case "normal":
      return {
        bg: "bg-sky-500/15",
        text: "text-sky-300",
        border: "border-sky-500/35",
        ring: "#38bdf8",
        label: "Normal",
      };
    case "low":
      return {
        bg: "bg-emerald-500/15",
        text: "text-emerald-300",
        border: "border-emerald-500/30",
        ring: "#34d399",
        label: "Low",
      };
    default:
      return {
        bg: "bg-slate-700/40",
        text: "text-slate-300",
        border: "border-slate-600/50",
        ring: "#94a3b8",
        label: "FYI",
      };
  }
}

export const CATEGORIES = [
  "bill",
  "utility",
  "medical",
  "medication",
  "appointment",
  "financial",
  "home",
  "school",
  "insurance",
  "government",
  "delivery",
  "general",
] as const;

export const MEMBER_COLORS = [
  "#38bdf8", // sky
  "#2dd4bf", // teal
  "#f59e0b", // amber
  "#f472b6", // pink
  "#a78bfa", // violet
  "#34d399", // emerald
  "#fb7185", // rose
  "#fb923c", // orange
];
