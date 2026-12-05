import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import type { LampPhase } from "../sim/lamps";

export function Button({
  active,
  variant = "default",
  size = "md",
  className = "",
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  variant?: "default" | "primary" | "danger" | "ghost" | "info";
  size?: "sm" | "md";
}) {
  const sizes = {
    sm: "px-2 py-1 text-[11px]",
    md: "px-2.5 py-1.5 text-xs",
  };
  const base =
    "inline-flex items-center justify-center gap-1.5 rounded-md border font-medium transition select-none disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer";
  const variants = {
    default: active
      ? "border-amber-400/75 bg-amber-400/18 text-amber-100 shadow-inner shadow-amber-500/10"
      : "border-white/10 bg-white/[0.04] text-slate-200 hover:bg-white/[0.09] hover:border-white/15",
    primary: "border-amber-400/70 bg-amber-400 text-slate-950 font-semibold hover:bg-amber-300",
    info: active
      ? "border-sky-400/75 bg-sky-400/20 text-sky-100"
      : "border-sky-400/30 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20",
    danger: "border-red-400/45 bg-red-500/15 text-red-200 hover:bg-red-500/25",
    ghost: "border-transparent bg-transparent text-slate-300 hover:bg-white/10",
  };
  return (
    <button type="button" className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: { id: T; label: string; badge?: number }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="flex gap-1 border-b border-white/8 bg-black/25 px-2.5 py-1.5">
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            className={`flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
              active
                ? "bg-white/12 text-amber-200 shadow-sm ring-1 ring-amber-400/35"
                : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
            }`}
          >
            <span>{item.label}</span>
            {item.badge !== undefined && item.badge > 0 && (
              <span className="rounded-full bg-red-500/80 px-1.5 text-[9px] font-bold text-white">{item.badge}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Section({
  title,
  children,
  right,
  compact,
}: {
  title: string;
  children: ReactNode;
  right?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`border-b border-white/[0.06] px-3 ${compact ? "py-2.5" : "py-3"} last:border-b-0`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-400">{title}</h3>
        {right}
      </div>
      {children}
    </div>
  );
}

export function Select({ className = "", ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`w-full rounded-md border border-white/10 bg-slate-900/90 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-amber-400/60 ${className}`}
      {...rest}
    />
  );
}

export function TextInput({ className = "", ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full rounded-md border border-white/10 bg-slate-900/90 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-amber-400/60 ${className}`}
      {...rest}
    />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[10px] uppercase tracking-wider text-slate-400">{label}</span>
      {children}
    </label>
  );
}

export function Stat({
  label,
  value,
  accent,
  tone,
}: {
  label: string;
  value: ReactNode;
  accent?: boolean;
  tone?: "default" | "good" | "warn" | "bad" | "info";
}) {
  const color =
    tone === "bad"
      ? "text-red-300"
      : tone === "good"
        ? "text-emerald-300"
        : tone === "info"
          ? "text-sky-300"
          : tone === "warn" || accent
            ? "text-amber-300"
            : "text-slate-100";
  return (
    <div className="rounded-md border border-white/[0.06] bg-black/30 px-2 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`truncate font-mono text-[11px] font-medium ${color}`}>{value}</div>
    </div>
  );
}

export function Badge({
  children,
  tone = "default",
  className = "",
}: {
  children: ReactNode;
  tone?: "default" | "good" | "warn" | "bad" | "info";
  className?: string;
}) {
  const tones = {
    default: "border-white/10 bg-white/[0.05] text-slate-300",
    good: "border-emerald-400/35 bg-emerald-400/12 text-emerald-300",
    warn: "border-amber-400/35 bg-amber-400/12 text-amber-200",
    info: "border-sky-400/35 bg-sky-400/12 text-sky-200",
    bad: "border-red-400/40 bg-red-500/15 text-red-200",
  };
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function Swatch({ color, glow }: { color: string; glow?: boolean }) {
  return (
    <span
      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-white/25"
      style={{
        backgroundColor: color,
        boxShadow: glow ? `0 0 8px ${color}` : undefined,
      }}
    />
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = "",
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-[11px] text-zinc-300">
      <span className="w-24 shrink-0 text-zinc-400">{label}</span>
      <input
        type="range"
        className="h-1.5 flex-1 accent-amber-400"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-12 text-right font-mono text-amber-300">
        {value}
        {suffix}
      </span>
    </label>
  );
}

export function ProgressBar({ value, color = "#fbbf24" }: { value: number; color?: string }) {
  const pct = Math.max(0, Math.min(100, value * 100));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
      <div className="h-full rounded-full transition-[width] duration-150" style={{ width: `${pct}%`, backgroundColor: color }} />
    </div>
  );
}

export function formatHours(h: number): string {
  if (h >= 10000) return `${(h / 1000).toFixed(1)}k h`;
  if (h >= 1000) return `${h.toFixed(0)} h`;
  if (h >= 10) return `${h.toFixed(1)} h`;
  return `${h.toFixed(2)} h`;
}

export function lampTone(condition: string): "good" | "warn" | "bad" {
  if (condition.startsWith("FAILED")) return "bad";
  if (condition === "Degraded") return "bad";
  if (condition === "Aged") return "warn";
  return "good";
}

export function phaseTone(phase: LampPhase): "default" | "good" | "warn" | "bad" | "info" {
  switch (phase) {
    case "on":
      return "good";
    case "igniting":
      return "info";
    case "warming":
    case "preheat":
    case "cooling":
    case "derated":
    case "restrike":
      return "warn";
    case "cycling":
    case "failed":
      return "bad";
    default:
      return "default";
  }
}
