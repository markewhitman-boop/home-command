import type { HouseholdMember, UrgencyBand } from "../types/home";
import { urgencyStyles } from "../lib/format";

export function StatusRing({
  value,
  max,
  label,
  sublabel,
  color = "#38bdf8",
  size = 78,
  displayText,
  onClick,
}: {
  value: number;
  max: number;
  label: string;
  sublabel?: string;
  color?: string;
  size?: number;
  displayText?: string;
  onClick?: () => void;
}) {
  const strokeWidth = 7;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const dashOffset = circumference * (1 - pct);

  const Tag = onClick ? "button" : "div";

  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`cmd-card rounded-2xl p-3 flex flex-col items-center justify-center text-center transition ${
        onClick ? "hover:border-sky-400/50 active:scale-[0.98] cursor-pointer" : ""
      }`}
    >
      <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgba(51,65,85,0.6)"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{
              transition: "stroke-dashoffset 0.55s cubic-bezier(0.22, 1, 0.36, 1)",
              filter: `drop-shadow(0 0 6px ${color}55)`,
            }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-lg font-bold tracking-tight text-slate-50 leading-none">
            {displayText ?? value}
          </span>
        </div>
      </div>
      <div className="mt-2 text-xs font-semibold text-slate-200 leading-tight">{label}</div>
      {sublabel && <div className="text-[11px] text-slate-400 leading-tight mt-0.5">{sublabel}</div>}
    </Tag>
  );
}

export function FuelGaugeBar({
  label,
  value,
  max,
  color = "#38bdf8",
  rightText,
  active = false,
  onClick,
}: {
  label: string;
  value: number;
  max: number;
  color?: string;
  rightText?: string;
  active?: boolean;
  onClick?: () => void;
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left rounded-xl px-2.5 py-2 transition border ${
        active
          ? "bg-slate-800/90 border-sky-400/60"
          : "bg-slate-900/50 border-slate-800/80 hover:border-slate-700"
      }`}
    >
      <div className="flex items-center justify-between text-xs mb-1.5">
        <span className="font-medium text-slate-200 flex items-center gap-1.5 truncate">
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
          <span className="truncate">{label}</span>
        </span>
        <span className="text-slate-400 font-medium tabular-nums shrink-0 ml-2">
          {rightText ?? `${value}`}
        </span>
      </div>
      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${Math.max(pct, value > 0 ? 8 : 0)}%`,
            backgroundColor: color,
            boxShadow: `0 0 8px ${color}66`,
          }}
        />
      </div>
    </button>
  );
}

export function PriorityPill({
  score,
  band,
}: {
  score: number;
  band: UrgencyBand;
}) {
  const st = urgencyStyles(band);
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${st.bg} ${st.text} ${st.border}`}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: st.ring }} />
      {st.label} · {score}
    </span>
  );
}

export function MemberBadge({
  member,
  size = "sm",
}: {
  member: HouseholdMember | undefined | null;
  size?: "xs" | "sm";
}) {
  if (!member) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-slate-800 text-slate-400 border border-slate-700">
        Unassigned
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-medium border ${
        size === "xs" ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
      }`}
      style={{
        backgroundColor: `${member.color_hex}1f`,
        borderColor: `${member.color_hex}55`,
        color: member.color_hex,
      }}
    >
      <span
        className="w-4 h-4 rounded-full text-[9px] font-bold flex items-center justify-center text-slate-950"
        style={{ backgroundColor: member.color_hex }}
      >
        {member.initials.slice(0, 2).toUpperCase()}
      </span>
      {member.name}
    </span>
  );
}
